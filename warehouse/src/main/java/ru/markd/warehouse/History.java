package ru.markd.warehouse;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

@RestController
class History {
  private final Accounts accounts;
  private final JdbcTemplate db;

  History(Accounts accounts, JdbcTemplate db) {
    this.accounts = accounts;
    this.db = db;
  }

  record Cursor(@NotNull Instant occurred, @NotBlank @Size(max=40) String key) {}
  record Query(@Valid Cursor before, @NotNull @Pattern(regexp="all|receipt|shipment|reservation|cancel|expiry") String kind,
               @NotNull @Size(max=120) String search) {}
  record Event(String key, Instant occurred, String kind, String model, boolean enclosed, int quantity,
               String employee, String client) {}
  record Page(List<Event> events, boolean more) {}

  @PostMapping("/api/history")
  public Page list(@RequestHeader("Authorization") String auth, @Valid @RequestBody Query query) {
    accounts.require(auth, false);
    var args = new ArrayList<Object>();
    var sql = new StringBuilder("""
        select h.*, p.model, s.name
        from stock_history h join products p on p.id=h.product left join staff s on s.id=h.employee
        where true
        """);
    if (query.before() != null) {
      sql.append(" and (h.occurred,h.event_key) < (?,?)");
      args.add(Timestamp.from(query.before().occurred()));
      args.add(query.before().key());
    }
    if (!query.kind().equals("all")) {
      sql.append(" and h.kind=?");
      args.add(query.kind());
    }
    if (!query.search().isBlank()) {
      sql.append(" and strpos(lower(concat_ws(' ',p.model,s.name,h.client)),lower(?))>0");
      args.add(query.search().strip());
    }
    sql.append(" order by h.occurred desc,h.event_key desc limit 51");
    var events = db.query(sql.toString(), (rs, i) -> new Event(rs.getString("event_key"),
        rs.getTimestamp("occurred").toInstant(), rs.getString("kind"), rs.getString("model"),
        rs.getBoolean("enclosed"), rs.getInt("quantity"), rs.getString("name"), rs.getString("client")), args.toArray());
    return new Page(events.subList(0, Math.min(50, events.size())), events.size() > 50);
  }
}
