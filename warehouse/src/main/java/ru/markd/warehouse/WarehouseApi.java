package ru.markd.warehouse;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import tools.jackson.databind.ObjectMapper;

@RestController
@RequestMapping("/api")
public class WarehouseApi {
  private final Accounts accounts;
  private final Stock stock;
  private final JdbcTemplate db;
  private final ObjectMapper json;

  WarehouseApi(Accounts accounts, Stock stock, JdbcTemplate db, ObjectMapper json) {
    this.accounts = accounts;
    this.stock = stock;
    this.db = db;
    this.json = json;
  }

  @GetMapping("/stock")
  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public Map<String,Object> snapshot(@RequestHeader("Authorization") String auth) {
    var user = accounts.require(auth, false);
    return Map.of("user", user, "items", stock.items(user.admin()), "bookings", stock.active(),
        "staff", user.admin() ? accounts.all() : List.of(),
        "discountAlerts", user.admin() ? unread(user.id()) : List.of());
  }

  record DiscountAlert(UUID id, String manager, int basisPoints, Instant created) {}
  record DiscountAttempt(@NotNull @Min(501) @Max(99999999) Integer basisPoints) {}

  private List<DiscountAlert> unread(UUID admin) {
    return db.query("""
        select a.* from discount_alerts a where not exists
          (select from discount_alert_reads r where r.employee=? and r.alert=a.id)
        order by a.created desc,a.id desc limit 20
        """, (rs, i) -> new DiscountAlert(rs.getObject("id", UUID.class), rs.getString("manager"),
        rs.getInt("basis_points"), rs.getTimestamp("created").toInstant()), admin);
  }

  @PostMapping("/discount-alerts")
  @Transactional
  public void reportDiscount(@RequestHeader("Authorization") String auth, @RequestHeader("Idempotency-Key") UUID key,
                             @Valid @RequestBody DiscountAttempt attempt) {
    var user = accounts.requireForWrite(auth, false);
    if (user.admin() || replay(user.id(), key, attempt)) return;
    db.update("insert into discount_alerts(employee,manager,basis_points) values(?,?,?)",
        user.id(), user.name(), attempt.basisPoints());
  }

  @PostMapping("/discount-alerts/{id}/read")
  @Transactional
  public void markRead(@RequestHeader("Authorization") String auth, @PathVariable UUID id) {
    var user = accounts.requireForWrite(auth, true);
    db.update("""
        insert into discount_alert_reads(employee,alert)
        select ?, id from discount_alerts where id=? on conflict do nothing
        """, user.id(), id);
  }

  @GetMapping("/ready")
  public ResponseEntity<Void> ready() {
    boolean ready = Boolean.TRUE.equals(db.queryForObject(
        "select exists(select 1 from staff where admin and enabled)", Boolean.class));
    return ResponseEntity.status(ready ? 204 : 503).build();
  }

  @PostMapping("/products")
  @Transactional
  public void save(@RequestHeader("Authorization") String auth, @Valid @RequestBody Product product) {
    accounts.requireForWrite(auth, true);
    stock.save(product);
  }

  record Movement(@NotNull UUID product, @NotNull Boolean enclosed, int delta, UUID reservation) {}

  // Claim the key in the stock transaction. A concurrent duplicate waits for commit or rollback.
  boolean replay(UUID employee, UUID key, Object payload) {
    String fingerprint = Digests.sha256(json.writeValueAsBytes(payload));
    if (db.update("""
        insert into stock_requests(employee,request_id,fingerprint) values(?,?,?) on conflict do nothing
        """, employee, key, fingerprint) == 1) return false;
    String saved = db.queryForObject("select fingerprint from stock_requests where employee=? and request_id=?",
        String.class, employee, key);
    if (!fingerprint.equals(saved))
      throw new Problem(409, "Операция уже выполнена с другими данными. Проверьте склад и откройте форму заново.");
    return true;
  }

  @PostMapping("/movements")
  @Transactional
  public void move(@RequestHeader("Authorization") String auth, @RequestHeader("Idempotency-Key") UUID key,
      @Valid @RequestBody Movement m) {
    var user = accounts.requireForWrite(auth, true);
    if (replay(user.id(), key, m)) return;
    stock.move(user.id(), m.product(), m.enclosed(), m.delta(), m.reservation());
  }

  @PostMapping(value = "/reservations", params = "product")
  @Transactional
  public void reserve(@RequestHeader("Authorization") String auth, @RequestHeader("Idempotency-Key") UUID key,
      @RequestParam UUID product,
      @RequestParam boolean enclosed, @RequestParam int quantity, @RequestParam String client,
      @RequestParam(required=false) MultipartFile file) throws IOException {
    reserveAll(auth, key, List.of(new Stock.Line(product, enclosed, quantity)), client, file);
  }

  @PostMapping(value = "/reservations", params = "!product")
  @Transactional
  public void reserveBatch(@RequestHeader("Authorization") String auth, @RequestHeader("Idempotency-Key") UUID key,
      @RequestPart("lines") jakarta.servlet.http.Part lines,
      @RequestParam String client, @RequestParam(required=false) MultipartFile file) throws IOException {
    if (lines.getSize() > 128 * 1024) throw new Problem(413, "Список моделей слишком велик");
    try (var stream = lines.getInputStream()) {
      var entries = json.readValue(stream, Stock.Line[].class);
      reserveAll(auth, key, entries == null ? null : Arrays.asList(entries), client, file);
    } catch (tools.jackson.core.JacksonException e) {
      throw new Problem(400, "Проверьте список моделей");
    }
  }

  @Transactional
  public void reserveAll(String auth, UUID key, List<Stock.Line> lines,
      String client, MultipartFile file) throws IOException {
    var user = accounts.requireForWrite(auth, false);
    if (lines == null || lines.isEmpty()) throw new Problem(400, "Выберите модели для брони");
    if (lines.size() > 500) throw new Problem(413, "За один раз можно забронировать до 500 моделей");
    if (client.isBlank() || client.length() > 200) throw new Problem(400, "Укажите клиента");
    String filename = null;
    byte[] bytes = null;
    if (file != null) {
      filename = file.getOriginalFilename();
      if (filename == null || !filename.matches("(?i)[^/\\\\:\\p{Cntrl}]{1,180}\\.(pdf|markd)"))
        throw new Problem(400, "Выберите PDF или MarkD");
      bytes = file.getBytes();
      if (filename.toLowerCase(Locale.ROOT).endsWith(".pdf")) {
        if (bytes.length < 5 || !new String(bytes, 0, 5, StandardCharsets.US_ASCII).equals("%PDF-"))
          throw new Problem(400, "Файл не является PDF");
      } else {
        try {
          var root = json.readTree(bytes);
          if (!root.path("pages").isArray() || !root.path("schemaVersion").isNumber())
            throw new Problem(400, "Файл не является проектом MarkD");
        } catch (tools.jackson.core.JacksonException e) {
          throw new Problem(400, "Повреждённый файл MarkD");
        }
      }
    }
    if (replay(user.id(), key, Arrays.asList(lines, client, filename, bytes == null ? null : Digests.sha256(bytes)))) return;
    stock.reserveAll(user.id(), lines, client, filename, bytes);
  }

  @PostMapping("/reservations/{id}/cancel")
  @Transactional
  public void cancel(@RequestHeader("Authorization") String auth, @PathVariable UUID id) {
    stock.cancel(accounts.requireForWrite(auth, false), id);
  }

  @GetMapping("/reservations/{id}/file")
  public ResponseEntity<byte[]> download(@RequestHeader("Authorization") String auth, @PathVariable UUID id) {
    accounts.require(auth, false);
    var file = db.queryForList("""
        select coalesce(f.filename,r.filename) as filename, coalesce(f.attachment,r.attachment) as attachment
        from reservations r left join reservation_files f on f.id=r.file_id
        where r.id=? and (r.file_id is not null or r.filename is not null)
        """, id)
        .stream().findFirst().orElseThrow(() -> new Problem(404, "Вложение не найдено"));
    String name = file.get("filename").toString();
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).contentType(MediaType.APPLICATION_OCTET_STREAM)
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Disposition", ContentDisposition.attachment().filename(name, StandardCharsets.UTF_8).build().toString())
        .body((byte[]) file.get("attachment"));
  }
}
