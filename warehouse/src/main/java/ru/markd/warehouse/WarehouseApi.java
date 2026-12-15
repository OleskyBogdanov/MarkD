package ru.markd.warehouse;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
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
        "staff", user.admin() ? accounts.all() : List.of());
  }

  @PostMapping("/products")
  public void save(@RequestHeader("Authorization") String auth, @Valid @RequestBody Product product) {
    accounts.require(auth, true);
    stock.save(product);
  }

  record Movement(@NotNull UUID product, @NotNull Boolean enclosed, int delta, UUID reservation) {}

  @PostMapping("/movements")
  public void move(@RequestHeader("Authorization") String auth, @Valid @RequestBody Movement m) {
    var user = accounts.require(auth, true);
    stock.move(user.id(), m.product(), m.enclosed(), m.delta(), m.reservation());
  }

  @PostMapping(value = "/reservations", params = "product")
  public void reserve(@RequestHeader("Authorization") String auth, @RequestParam UUID product,
      @RequestParam boolean enclosed, @RequestParam int quantity, @RequestParam String client,
      @RequestParam(required=false) MultipartFile file) throws IOException {
    reserveAll(auth, List.of(new Stock.Line(product, enclosed, quantity)), client, file);
  }

  @PostMapping(value = "/reservations", params = "!product")
  public void reserveAll(@RequestHeader("Authorization") String auth, @RequestPart("lines") List<Stock.Line> lines,
      @RequestParam String client, @RequestParam(required=false) MultipartFile file) throws IOException {
    var user = accounts.require(auth, false);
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
    stock.reserveAll(user.id(), lines, client, filename, bytes);
  }

  @PostMapping("/reservations/{id}/cancel")
  public void cancel(@RequestHeader("Authorization") String auth, @PathVariable UUID id) {
    stock.cancel(accounts.require(auth, false), id);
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
