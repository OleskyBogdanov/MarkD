package ru.markd.warehouse;

import java.time.*;
import java.sql.Timestamp;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

@Service
class Stock {
  private final JdbcTemplate db;
  private final ObjectMapper json;
  private final Clock clock;
  private final WorkCalendar calendar;

  Stock(JdbcTemplate db, ObjectMapper json, Clock clock, WorkCalendar calendar) {
    this.db = db;
    this.json = json;
    this.clock = clock;
    this.calendar = calendar;
  }

  record Item(UUID id, Product details, int openStock, int enclosedStock, boolean archived, String specification,
              long version) {}
  record Line(UUID product, Boolean enclosed, int quantity) {}
  record Booking(UUID id, UUID product, UUID employee, String manager, String client,
                 boolean enclosed, int quantity, int remaining, Instant expires, String filename, String offerCode) {}

  List<Item> items(boolean admin) {
    return db.query("select * from products where ? or not archived order by model",
        (rs, i) -> new Item(rs.getObject("id", UUID.class),
            json.readValue(rs.getString("details"), Product.class), rs.getInt("uncovered"),
            rs.getInt("enclosed"), rs.getBoolean("archived"), rs.getString("specification"), rs.getLong("version")), admin);
  }

  List<Booking> active() {
    return db.query("""
        select r.id,r.product,r.employee,s.name,r.client,r.enclosed,r.quantity,r.remaining,r.expires,
               coalesce(f.filename,r.filename) as filename,r.offer_code
        from reservations r join staff s on s.id=r.employee
        left join reservation_files f on f.id=r.file_id
        where r.remaining>0 and cancelled is null and expires>? order by expires,r.created
        """, (rs, i) -> new Booking(rs.getObject("id",UUID.class), rs.getObject("product",UUID.class),
        rs.getObject("employee",UUID.class), rs.getString("name"), rs.getString("client"),
        rs.getBoolean("enclosed"), rs.getInt("quantity"), rs.getInt("remaining"),
        rs.getTimestamp("expires").toInstant(), rs.getString("filename"),rs.getString("offer_code")), Timestamp.from(clock.instant()));
  }

  // Every availability check and change for a model takes the same lock first.
  private Map<String,Object> lock(UUID product) {
    return db.queryForList("select * from products where id=? for update", product).stream()
        .findFirst().orElseThrow(() -> new Problem(404, "Модель не найдена"));
  }

  @Transactional
  public UUID save(Product p) {
    p.validate();
    String details = json.writeValueAsString(p);
    if (p.id() == null)
      return db.queryForObject("insert into products(model,details,archived) values(?,?::jsonb - 'version',?) returning id",
          UUID.class, p.model().strip(), details, p.archived());
    var row = lock(p.id());
    Problem.checkVersion(p.version(), (long) row.get("version"));
    if ((int) row.get("enclosed") > 0 && (p.archived() || p.enclosedPriceKopecks() == null)
        || (int) row.get("uncovered") > 0 && (p.archived() || p.openPriceKopecks() == null))
      throw new Problem(409, "Нельзя убрать цену или архивировать модель с остатком");
    db.update("update products set model=?,details=?::jsonb - 'version',archived=?,version=version+1 where id=?",
        p.model().strip(), details, p.archived(), p.id());
    return p.id();
  }

  private int lockStock(UUID id, boolean enclosed) {
    var row = lock(id);
    Product p = json.readValue(row.get("details").toString(), Product.class);
    if ((boolean) row.get("archived") || (enclosed ? p.enclosedPriceKopecks() : p.openPriceKopecks()) == null)
      throw new Problem(409, "Исполнение недоступно");
    return (int) row.get(enclosed ? "enclosed" : "uncovered");
  }

  private int available(UUID id, boolean enclosed) {
    int total = lockStock(id, enclosed);
    int held = db.queryForObject("""
        select coalesce(sum(remaining),0) from reservations
        where product=? and enclosed=? and cancelled is null and expires>? and remaining>0
        """, Integer.class, id, enclosed, Timestamp.from(clock.instant()));
    return total - held;
  }

  private void check(int free, int quantity) {
    if (quantity <= 0) throw new Problem(400, "Укажите положительное количество");
    if (quantity > free) throw new Problem(409, "Свободно только " + free + " шт. Остатки обновлены.");
  }

  @Transactional
  public void reserve(UUID employee, UUID product, boolean enclosed, int quantity,
                      String client, String filename, byte[] bytes) {
    reserveAll(employee, List.of(new Line(product, enclosed, quantity)), client, filename, bytes);
  }

  @Transactional
  public void reserveAll(UUID employee, List<Line> lines, String client, String filename, byte[] bytes) {
    reserveLines(employee, lines, client, filename, bytes, null, null);
  }

  @Transactional
  public void reserveOffer(UUID employee, List<Line> lines, String client, UUID file, String code) {
    reserveLines(employee, lines, client, null, null, file, code);
  }

  private void reserveLines(UUID employee, List<Line> lines, String client, String filename, byte[] bytes,
                            UUID file, String code) {
    if (lines == null || lines.isEmpty()) throw new Problem(400, "Выберите модели для брони");
    var seen = new HashSet<String>();
    for (var line : lines) {
      if (line == null || line.product() == null || line.enclosed() == null || line.quantity() <= 0)
        throw new Problem(400, "Проверьте модель, исполнение и количество");
      if (!seen.add(line.product() + (code == null ? "" : ":" + line.enclosed())))
        throw new Problem(400, "Модель повторяется в заявке");
    }
    // Always lock overlapping selections in the same order, independent of click order.
    for (var line : lines.stream().sorted(Comparator.comparing(Line::product)).toList()) {
      check(available(line.product(), line.enclosed()), line.quantity());
    }
    var expires = Timestamp.from(calendar.deadline(clock));
    UUID fileId = bytes == null ? file : db.queryForObject(
        "insert into reservation_files(filename,attachment) values(?,?) returning id", UUID.class, filename, bytes);
    for (var line : lines) {
      db.update("""
          insert into reservations(employee,product,enclosed,quantity,remaining,client,expires,file_id,offer_code)
          values(?,?,?,?,?,?,?,?,?)
          """, employee, line.product(), line.enclosed(), line.quantity(), line.quantity(), client.strip(), expires, fileId, code);
    }
  }

  @Transactional
  public void cancel(Accounts.User user, UUID id) {
    var products = db.queryForList("select product from reservations where id=?", UUID.class, id);
    if (products.isEmpty()) throw new Problem(404, "Бронь не найдена");
    lock(products.getFirst());
    int updated = db.update("""
        update reservations set cancelled=clock_timestamp(), cancelled_by=?
        where id=? and (employee=? or ?) and cancelled is null and remaining>0 and expires>?
        """, user.id(), id, user.id(), user.admin(), Timestamp.from(clock.instant()));
    if (updated == 0) throw new Problem(403, "Снять можно только свою активную бронь или бронь с правами администратора");
  }

  @Transactional
  public void move(UUID employee, UUID product, boolean enclosed, int delta, UUID reservation) {
    if (delta == 0 || Math.abs((long) delta) > 1000000) throw new Problem(400, "Проверьте количество");
    if (delta > 0) {
      if (reservation != null) throw new Problem(400, "Для брони возможна только отгрузка");
      if (lockStock(product, enclosed) > Integer.MAX_VALUE - delta)
        throw new Problem(409, "Превышен максимальный остаток для исполнения");
    } else if (reservation == null) {
      check(available(product, enclosed), -delta);
    } else {
      lockStock(product, enclosed);
      int changed = db.update("""
          update reservations set remaining=remaining+?
          where id=? and product=? and enclosed=? and cancelled is null and expires>? and remaining>=?
          """, delta, reservation, product, enclosed, Timestamp.from(clock.instant()), -delta);
      if (changed == 0) throw new Problem(409, "Бронь истекла или количество превышает остаток брони");
    }
    db.update(enclosed ? "update products set enclosed=enclosed+? where id=?"
        : "update products set uncovered=uncovered+? where id=?", delta, product);
    db.update("insert into movements(product,employee,reservation,enclosed,delta) values(?,?,?,?,?)",
        product, employee, reservation, enclosed, delta);
  }
}
