package ru.markd.warehouse;

import java.util.*;
import java.security.*;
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
  record User(UUID id, String login, String name, boolean admin, boolean enabled) {}
  record Login(@NotBlank @Size(max=80) String login, @NotBlank @Size(max=256) String password) {}
  record Account(UUID id, @NotBlank @Size(max=80) String login, @NotBlank @Size(max=150) String name,
                 @Size(max=256) String password, boolean admin, boolean enabled) {}

  private final JdbcTemplate db;
  private final String initialPassword;
  private final Pbkdf2PasswordEncoder passwords = Pbkdf2PasswordEncoder.defaultsForSpringSecurity_v5_8();
  private final String dummy = passwords.encode(UUID.randomUUID().toString());

  Accounts(JdbcTemplate db, @Value("${ADMIN_PASSWORD:}") String initialPassword) {
    this.db = db;
    this.initialPassword = initialPassword;
  }

  @Override
  public void run(ApplicationArguments args) {
    if (db.queryForObject("select count(*) from staff", Long.class) == 0) {
      create("admin", "Администратор", initialPassword, true);
    }
  }

  private String encode(String raw) {
    if (raw == null || raw.strip().length() < 12 || raw.length() > 256)
      throw new Problem(400, "Пароль должен содержать от 12 до 256 символов");
    return passwords.encode(raw);
  }

  UUID create(String login, String name, String password, boolean admin) {
    return create(login, name, password, admin, true);
  }

  private UUID create(String login, String name, String password, boolean admin, boolean enabled) {
    return db.queryForObject("""
        insert into staff(login,name,password_hash,admin,enabled) values(?,?,?,?,?) returning id
        """, UUID.class, login.strip().toLowerCase(Locale.ROOT), name.strip(), encode(password), admin, enabled);
  }

  private static String hash(String token) {
    try {
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
          .digest(token.getBytes(StandardCharsets.UTF_8)));
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException(e);
    }
  }

  private static User user(java.sql.ResultSet rs, int i) throws java.sql.SQLException {
    return new User(rs.getObject("id", UUID.class), rs.getString("login"), rs.getString("name"),
        rs.getBoolean("admin"), rs.getBoolean("enabled"));
  }

  @PostMapping("/login")
  @Transactional
  public Map<String,String> login(@Valid @RequestBody Login input) {
    var rows = db.queryForList("select id,password_hash from staff where login=? and enabled for share",
        input.login().strip().toLowerCase(Locale.ROOT));
    String encoded = rows.isEmpty() ? dummy : (String) rows.getFirst().get("password_hash");
    if (!passwords.matches(input.password(), encoded) || rows.isEmpty())
      throw new Problem(401, "Неверный логин или пароль");
    String token = UUID.randomUUID().toString() + UUID.randomUUID();
    db.update("delete from sessions where expires <= now()");
    db.update("insert into sessions(token_hash,employee) values(?,?)", hash(token), rows.getFirst().get("id"));
    return Map.of("token", token);
  }

  User require(String auth, boolean admin) {
    if (auth == null || !auth.startsWith("Bearer ")) throw new Problem(401, "Войдите в склад");
    var current = db.query("""
        select s.* from staff s join sessions t on s.id=t.employee
        where s.enabled and t.token_hash=? and t.expires > now()
        """, Accounts::user, hash(auth.substring(7))).stream().findFirst()
        .orElseThrow(() -> new Problem(401, "Войдите в склад повторно"));
    if (admin && !current.admin()) throw new Problem(403, "Требуются права администратора");
    return current;
  }

  @PostMapping("/logout")
  public void logout(@RequestHeader("Authorization") String auth) {
    if (auth.startsWith("Bearer ")) db.update("delete from sessions where token_hash=?", hash(auth.substring(7)));
  }

  List<User> all() {
    return db.query("select id,login,name,admin,enabled from staff order by login", Accounts::user);
  }

  @PostMapping("/staff")
  @Transactional
  public void save(@RequestHeader("Authorization") String auth, @Valid @RequestBody Account account) {
    // Serialize role changes so two administrators cannot disable each other simultaneously.
    db.queryForList("select id from staff where admin and enabled order by id for update");
    User me = require(auth, true);
    if (account.id() == null) {
      create(account.login(), account.name(), account.password(), account.admin(), account.enabled());
      return;
    }
    if (me.id().equals(account.id()) && (!account.enabled() || !account.admin()))
      throw new Problem(400, "Нельзя отключить свою учётную запись или снять свои права");
    String password = account.password() == null || account.password().isEmpty() ? null : encode(account.password());
    int updated = db.update("""
        update staff set login=?,name=?,enabled=?,admin=?,password_hash=coalesce(?,password_hash) where id=?
        """, account.login().strip().toLowerCase(Locale.ROOT), account.name().strip(), account.enabled(),
        account.admin(), password, account.id());
    if (updated == 0) throw new Problem(404, "Сотрудник не найден");
    if (!account.enabled() || password != null)
      db.update("delete from sessions where employee=?", account.id());
  }
}
