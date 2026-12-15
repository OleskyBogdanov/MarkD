package ru.markd.warehouse;

import java.io.IOException;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.sql.*;
import java.util.*;
import java.time.Instant;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import tools.jackson.databind.ObjectMapper;

@RestController
@RequestMapping("/api/offers")
class Offers {
  private final Accounts accounts;
  private final Stock stock;
  private final WarehouseApi api;
  private final JdbcTemplate db;
  private final ObjectMapper json;

  Offers(Accounts accounts, Stock stock, WarehouseApi api, JdbcTemplate db, ObjectMapper json) {
    this.accounts = accounts;
    this.stock = stock;
    this.api = api;
    this.db = db;
    this.json = json;
  }

  static final String CODE = "KP-[0-9]{4}-[0-9]{6}";
  record Line(@NotNull UUID product, @NotBlank @Size(max=120) String model, boolean enclosed,
              @Min(1) @Max(1000000) int quantity, @PositiveOrZero long base, @PositiveOrZero Long avr,
              @Min(0) @Max(500) int discountBps, @PositiveOrZero long price) {}
  record Start(@NotEmpty @Size(max=500) List<@NotNull @Valid Line> lines) {}
  record Reference(@NotNull @Pattern(regexp=CODE) String code) {}
  record Lookup(@Pattern(regexp=CODE) String code, @Pattern(regexp="[a-f0-9]{64}") String digest) {}
  record Booking(@NotNull @Valid Lookup lookup, @NotBlank @Size(max=200) String client) {}
  record Cursor(@NotNull Instant created, @NotNull @Pattern(regexp=CODE) String code) {}
  record Query(@Valid Cursor before, @NotNull @Size(max=120) String search) {}
  record Offer(String code, String manager, Instant created, List<Line> lines, boolean booked) {}
  record Page(List<Offer> offers, boolean more) {}

  @PostMapping("/start")
  @Transactional
  public Reference start(@RequestHeader("Authorization") String auth, @RequestHeader("Idempotency-Key") UUID key,
                         @Valid @RequestBody Start input) {
    var user = accounts.requireForWrite(auth, false);
    if (api.replay(user.id(), key, input))
      return new Reference(db.queryForObject("select code from offers where employee=? and request_id=?",
          String.class, user.id(), key));
    var prices = new HashMap<UUID,Product>();
    for (var item : stock.items(false)) prices.put(item.id(), item.details());
    long total = 0;
    for (var line : input.lines()) {
      var p = prices.get(line.product());
      if (p == null || !p.model().equals(line.model()) ||
          !Objects.equals(line.enclosed() ? p.enclosedPriceKopecks() : p.openPriceKopecks(), line.base()) ||
          line.avr() != null && !line.avr().equals(p.avrPriceKopecks()))
        throw new Problem(409, "Изменился прайс. Добавьте " + line.model() + " из склада заново.");
      long gross = line.base() + (line.avr() == null ? 0 : line.avr());
      long price = BigInteger.valueOf(gross).multiply(BigInteger.valueOf(10000 - line.discountBps()))
          .add(BigInteger.valueOf(5000)).divide(BigInteger.valueOf(10000)).longValueExact();
      if (price != line.price() || gross > (9007199254740991L - total) / line.quantity())
        throw new Problem(400, "Проверьте цену, скидку и количество в КП");
      total += gross * line.quantity();
    }
    String code = db.query("""
        insert into offer_counters(year,last_number)
        values(extract(year from now() at time zone 'Europe/Moscow')::int,1)
        on conflict(year) do update set last_number=offer_counters.last_number+1
        where offer_counters.last_number<999999
        returning 'KP-'||year||'-'||lpad(last_number::text,6,'0')
        """, (rs,i) -> rs.getString(1)).stream().findFirst()
        .orElseThrow(() -> new Problem(409, "Исчерпан диапазон номеров КП за год"));
    db.update("insert into offers(code,employee,manager,request_id,lines) values(?,?,?,?,?::jsonb)",
        code, user.id(), user.name(), key, json.writeValueAsString(input.lines()));
    return new Reference(code);
  }

  @PostMapping("/finish")
  @Transactional
  public void finish(@RequestHeader("Authorization") String auth, @RequestParam String code,
                     @RequestParam MultipartFile file) throws IOException {
    var user = accounts.requireForWrite(auth, false);
    if (!code.matches(CODE) || file.getSize() > 64L*1024*1024) throw new Problem(400, "Проверьте номер и размер КП");
    var row = db.queryForList("""
        select digest from offers where code=? and employee=? and started>now()-interval '1 hour' for update
        """, code, user.id()).stream().findFirst().orElseThrow(() -> new Problem(404, "Повторите экспорт КП"));
    var bytes = file.getBytes();
    if (bytes.length < 5 || !new String(bytes, 0, 5, StandardCharsets.US_ASCII).equals("%PDF-"))
      throw new Problem(400, "Файл не является PDF");
    String digest = Digests.sha256(bytes);
    if (row.get("digest") != null) {
      if (!digest.equals(row.get("digest"))) throw new Problem(409, "Этот номер уже присвоен другому PDF");
      return;
    }
    var id = db.queryForObject("insert into reservation_files(filename,attachment) values(?,?) returning id",
        UUID.class, code + ".pdf", bytes);
    db.update("update offers set created=clock_timestamp(),digest=?,file_id=? where code=?", digest, id, code);
  }

  private static final String SELECT = """
      select o.code,o.manager,o.created,o.lines,
        exists(select from reservations r where r.offer_code=o.code and
          (r.remaining<r.quantity or (r.cancelled is null and r.expires>now() and r.remaining>0))) as booked
      from offers o where o.created is not null
      """;

  private Offer read(ResultSet rs, int index) throws SQLException {
    return new Offer(rs.getString("code"),rs.getString("manager"),rs.getTimestamp("created").toInstant(),
        List.of(json.readValue(rs.getString("lines"), Line[].class)),rs.getBoolean("booked"));
  }

  @PostMapping("/history")
  public Page history(@RequestHeader("Authorization") String auth, @Valid @RequestBody Query input) {
    var user = accounts.require(auth, false);
    var args = new ArrayList<Object>();
    var sql = new StringBuilder(SELECT);
    if (!user.admin()) {
      sql.append(" and o.employee=?");
      args.add(user.id());
    }
    if (input.before() != null) {
      sql.append(" and (o.created,o.code)<(?,?)");
      args.add(Timestamp.from(input.before().created()));
      args.add(input.before().code());
    }
    if (!input.search().isBlank()) {
      sql.append("""
           and (strpos(lower(o.code||' '||o.manager),lower(?))>0 or
            exists(select from jsonb_array_elements(o.lines) l where strpos(lower(l->>'model'),lower(?))>0))
          """);
      args.add(input.search().strip());
      args.add(input.search().strip());
    }
    var list = db.query(sql.append(" order by o.created desc,o.code desc limit 21").toString(), this::read, args.toArray());
    return new Page(list.subList(0, Math.min(20,list.size())), list.size()>20);
  }

  private Offer find(Accounts.User user, Lookup lookup, boolean lock) {
    if ((lookup.code()==null)==(lookup.digest()==null)) throw new Problem(400, "Укажите номер или PDF");
    // A sequential number alone must not expose another manager's offers.
    String clause = lookup.digest()!=null ? " and o.digest=?" : " and o.code=? and (o.employee=? or ?)";
    Object[] args = lookup.digest()!=null ? new Object[]{lookup.digest()} : new Object[]{lookup.code(),user.id(),user.admin()};
    if (lock) {
      // Read booking state in a fresh statement after a concurrent transaction releases the lock.
      if (db.queryForList("select o.code from offers o where o.created is not null"+clause+" for update", args).isEmpty())
        throw new Problem(404, "КП не найдено");
    }
    return db.query(SELECT+clause, this::read, args).stream().findFirst().orElseThrow(() -> new Problem(404,
        lookup.digest()!=null ? "Файл изменён или не зарегистрирован. Выберите исходный PDF из MarkD."
          : "КП не найдено. Для КП другого сотрудника выберите исходный PDF."));
  }

  @PostMapping("/lookup")
  public Offer lookup(@RequestHeader("Authorization") String auth, @Valid @RequestBody Lookup lookup) {
    return find(accounts.require(auth, false), lookup, false);
  }

  @PostMapping("/reserve")
  @Transactional
  public void reserve(@RequestHeader("Authorization") String auth, @RequestHeader("Idempotency-Key") UUID key,
                      @Valid @RequestBody Booking input) {
    var user = accounts.requireForWrite(auth, false);
    if (api.replay(user.id(), key, input)) return;
    var offer = find(user,input.lookup(),true);
    if (offer.booked()) throw new Problem(409,"По этому КП уже есть бронь или отгрузка.");
    record Variant(UUID product, boolean enclosed) {}
    var amounts = new LinkedHashMap<Variant,Integer>();
    for (var line : offer.lines())
      amounts.merge(new Variant(line.product(),line.enclosed()), line.quantity(), Integer::sum);
    var lines = amounts.entrySet().stream().map(e ->
        new Stock.Line(e.getKey().product(),e.getKey().enclosed(),e.getValue())).toList();
    var file = db.queryForObject("select file_id from offers where code=?",UUID.class,offer.code());
    stock.reserveOffer(user.id(),lines,input.client(),file,offer.code());
    // Product locks from reserveOffer are held until this transaction ends.
    var models = new HashMap<UUID,String>();
    db.query("select id, model from products where id in (select product from reservations where offer_code=?)",
        rs -> { models.put(rs.getObject("id",UUID.class), rs.getString("model")); }, offer.code());
    if (offer.lines().stream().anyMatch(line -> !line.model().strip().equals(models.get(line.product()))))
      throw new Problem(409, "Модель на складе переименована. Проверьте состав и сформируйте новое КП.");
  }

  @GetMapping("/{code}/file")
  public ResponseEntity<byte[]> download(@RequestHeader("Authorization") String auth, @PathVariable String code) {
    var user = accounts.require(auth,false);
    if (!code.matches(CODE)) throw new Problem(400,"Проверьте номер КП");
    var bytes = db.query("""
        select f.attachment from offers o join reservation_files f on f.id=o.file_id
        where o.code=? and (o.employee=? or ?)
        """, (rs,i) -> rs.getBytes(1),code,user.id(),user.admin()).stream().findFirst()
        .orElseThrow(() -> new Problem(404,"КП не найдено"));
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).contentType(MediaType.APPLICATION_OCTET_STREAM)
        .header("Content-Disposition","attachment; filename=\"" + code + ".pdf\"").body(bytes);
  }
}
