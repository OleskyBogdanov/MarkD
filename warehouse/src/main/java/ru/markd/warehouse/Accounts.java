package ru.markd.warehouse;

import java.util.*;
import java.nio.charset.StandardCharsets;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.Pbkdf2PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.ApplicationArguments;

@RestController
@org.springframework.core.annotation.Order(0)
@RequestMapping("/api")
public class Accounts implements ApplicationRunner {
  record User(UUID id, String login, String name, boolean admin, boolean enabled, long version) {}
  record Login(@NotBlank @Size(max=80) String login, @NotBlank @Size(max=256) String password) {
    @Override public String toString() { return "Login[redacted]"; }
  }
  record Account(UUID id, @NotBlank @Size(max=80) String login, @NotBlank @Size(max=150) String name,
                 @Size(max=256) String password, boolean admin, boolean enabled, Long version) {
    @Override public String toString() { return "Account[id=" + id + "]"; }
  }

  private static final class BadCredentials extends Problem {
    BadCredentials() { super(401, "Неверный логин или пароль"); }
  }

  private final JdbcTemplate db;
  private final String initialPassword;
  private static final String FORMAT = "{pbkdf2-sha256-600000}";
  private final Pbkdf2PasswordEncoder legacy = Pbkdf2PasswordEncoder.defaultsForSpringSecurity_v5_8();
  private final Pbkdf2PasswordEncoder passwords = new Pbkdf2PasswordEncoder("", 16, 600_000,
      Pbkdf2PasswordEncoder.SecretKeyFactoryAlgorithm.PBKDF2WithHmacSHA256);
  private final String dummy = encode(UUID.randomUUID().toString());

  Accounts(JdbcTemplate db, @Value("${ADMIN_PASSWORD:}") String initialPassword) {
    this.db = db;
    this.initialPassword = initialPassword;
  }

  @Override
  @Transactional
  public void run(ApplicationArguments args) {
    db.execute("lock table staff in share row exclusive mode");
    if (db.queryForObject("select count(*) from staff", Long.class) == 0) {
      create("admin", "Администратор", initialPassword, true);
    }
  }

  private String encodeNewPassword(String raw) {
    if (raw == null || raw.strip().length() < 12 || raw.length() > 256)
      throw new Problem(400, "Пароль должен содержать от 12 до 256 символов");
    return encode(raw);
  }

  private String encode(String raw) {
    return FORMAT + passwords.encode(raw);
  }

  UUID create(String login, String name, String password, boolean admin) {
    return create(login, name, password, admin, true);
  }

  private UUID create(String login, String name, String password, boolean admin, boolean enabled) {
    return db.queryForObject("""
        insert into staff(login,name,password_hash,admin,enabled) values(?,?,?,?,?) returning id
        """, UUID.class, login.strip().toLowerCase(Locale.ROOT), name.strip(), encodeNewPassword(password), admin, enabled);
  }

  private static String hash(String token) {
    return Digests.sha256(token.getBytes(StandardCharsets.UTF_8));
  }

  private static User user(java.sql.ResultSet rs, int i) throws java.sql.SQLException {
    return new User(rs.getObject("id", UUID.class), rs.getString("login"), rs.getString("name"),
        rs.getBoolean("admin"), rs.getBoolean("enabled"), rs.getLong("version"));
  }

  @PostMapping("/login")
  @Transactional(noRollbackFor = BadCredentials.class)
  public Map<String,String> login(@Valid @RequestBody Login input) {
    String login = input.login().strip().toLowerCase(Locale.ROOT);
    String key = hash(login);
    // The upsert serializes attempts for this login across all API instances.
    db.update("delete from login_attempts where expires <= now()");
    if (db.update("""
        insert into login_attempts(login_hash,attempts,expires) values(?,1,now()+interval '5 minutes')
        on conflict(login_hash) do update set attempts=login_attempts.attempts+1
        where login_attempts.attempts < 5
        """, key) == 0) throw new Problem(429, "Слишком много попыток входа. Повторите через 5 минут.");
    var rows = db.queryForList("select id,password_hash from staff where login=? and enabled for update", login);
    String encoded = rows.isEmpty() ? dummy : (String) rows.getFirst().get("password_hash");
    boolean old = encoded.matches("[0-9a-f]{96}");
    boolean valid = old ? legacy.matches(input.password(), encoded)
        : encoded.startsWith(FORMAT) && passwords.matches(input.password(), encoded.substring(FORMAT.length()));
    if (!valid || rows.isEmpty()) throw new BadCredentials();
    Object id = rows.getFirst().get("id");
    if (old) db.update("update staff set password_hash=? where id=?", encode(input.password()), id);
    db.update("delete from login_attempts where login_hash=?", key);
    String token = UUID.randomUUID().toString() + UUID.randomUUID();
    db.update("delete from sessions where expires <= now()");
    db.update("insert into sessions(token_hash,employee) values(?,?)", hash(token), id);
    return Map.of("token", token);
  }

  User require(String auth, boolean admin) {
    return authenticate(auth, admin, false);
  }

  User requireForWrite(String auth, boolean admin) {
    return authenticate(auth, admin, true);
  }

  private User authenticate(String auth, boolean admin, boolean lock) {
    if (auth == null || !auth.startsWith("Bearer ")) throw new Problem(401, "Войдите в склад");
    var current = db.query("""
        select s.id,s.login,s.name,s.enabled,s.admin,s.version from staff s join sessions t on s.id=t.employee
        where s.enabled and t.token_hash=? and t.expires > now()
        """ + (lock ? " for share of s,t" : ""), Accounts::user, hash(auth.substring(7))).stream().findFirst()
        .orElseThrow(() -> new Problem(401, "Войдите в склад повторно"));
    if (admin && !current.admin()) throw new Problem(403, "Требуются права администратора");
    return current;
  }

  @PostMapping("/logout")
  public void logout(@RequestHeader("Authorization") String auth) {
    if (auth.startsWith("Bearer ")) db.update("delete from sessions where token_hash=?", hash(auth.substring(7)));
  }

  List<User> all() {
    return db.query("select id,login,name,admin,enabled,version from staff order by login", Accounts::user);
  }

  @PostMapping("/staff")
  @Transactional
  public void save(@RequestHeader("Authorization") String auth, @Valid @RequestBody Account account) {
    require(auth, true);
    // Serialize role changes so two administrators cannot disable each other simultaneously.
    db.queryForList("select id from staff where admin and enabled order by id for update");
    User me = requireForWrite(auth, true);
    if (account.id() == null) {
      create(account.login(), account.name(), account.password(), account.admin(), account.enabled());
      return;
    }
    if (me.id().equals(account.id()) && (!account.enabled() || !account.admin()))
      throw new Problem(400, "Нельзя отключить свою учётную запись или снять свои права");
    User previous = db.query("select id,login,name,admin,enabled,version from staff where id=? for update",
        Accounts::user, account.id()).stream().findFirst().orElseThrow(() -> new Problem(404, "Сотрудник не найден"));
    Problem.checkVersion(account.version(), previous.version());
    String password = account.password() == null || account.password().isEmpty() ? null : encodeNewPassword(account.password());
    db.update("""
        update staff set login=?,name=?,enabled=?,admin=?,password_hash=coalesce(?,password_hash),
          version=version+1 where id=?
        """, account.login().strip().toLowerCase(Locale.ROOT), account.name().strip(), account.enabled(),
        account.admin(), password, account.id());
    if (!account.enabled() || password != null || previous.admin() != account.admin()
        || !previous.login().equals(account.login().strip().toLowerCase(Locale.ROOT)))
      db.update("delete from sessions where employee=?", account.id());
  }
}
