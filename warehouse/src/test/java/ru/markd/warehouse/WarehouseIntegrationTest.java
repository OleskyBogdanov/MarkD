package ru.markd.warehouse;

import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(properties = {
    "spring.datasource.url=jdbc:postgresql://127.0.0.1:${WAREHOUSE_TEST_PORT}/warehouse_test",
    "ADMIN_PASSWORD=warehouse-test-admin"
})
@EnabledIfEnvironmentVariable(named="WAREHOUSE_TEST_PORT", matches="[0-9]+")
class WarehouseIntegrationTest {
  @Autowired Specifications specifications;
  @Autowired Stock stock;
  @Autowired Accounts accounts;
  @Autowired WarehouseApi api;
  @Autowired JdbcTemplate db;

  private String login(String login) {
    return "Bearer " + accounts.login(new Accounts.Login(login, "warehouse-test-admin")).get("token");
  }

  @Test
  void newAccountRespectsAccessFlagUntilReenabled() {
    var admin = login("admin");
    var name = UUID.randomUUID().toString();
    accounts.save(admin, new Accounts.Account(null, name, "Тест", "warehouse-test-admin", false, false));
    var employee = accounts.all().stream().filter(u -> u.login().equals(name)).findFirst().orElseThrow();
    assertFalse(employee.enabled());
    assertEquals(401, assertThrows(Problem.class, () -> login(name)).status);
    accounts.save(admin, new Accounts.Account(employee.id(), name, "Тест", "", false, true));
    assertEquals(employee.id(), accounts.require(login(name), false).id());
  }

  private UUID create(int quantity) {
    var id = stock.save(new Product(null, "test-" + UUID.randomUUID(), "A", "B",
        "", "", "", "", "", "", "", "", "", null, 100L, null, false));
    stock.move(accounts.require(login("admin"), true).id(), id, true, quantity, null);
    return id;
  }

  private String manager() {
    String login = UUID.randomUUID().toString();
    accounts.create(login, "Тест", "warehouse-test-admin", false);
    return login(login);
  }

  private List<Stock.Booking> bookings(UUID id) {
    return stock.active().stream().filter(b -> b.product().equals(id)).toList();
  }

  @Test void specificationAccessAndInvalidFiles() {
    var product = create(1);
    var user = manager();
    var invalid = new MockMultipartFile("file", "sheet.pdf", "application/pdf", "missing header".getBytes());
    assertEquals(403, assertThrows(Problem.class, () -> specifications.upload(user, product, invalid)).status);
    assertEquals(400, assertThrows(Problem.class, () -> specifications.upload(login("admin"), product, invalid)).status);
    assertEquals(401, assertThrows(Problem.class, () -> specifications.download("Bearer bad", product, "a".repeat(64))).status);
    assertEquals(409, assertThrows(Problem.class, () -> specifications.download(user, product, "a".repeat(64))).status);
  }

  @Test void multiModelReservationIsAtomicAndSharesOneFile() throws Exception {
    UUID a = create(3), b = create(1);
    var author = manager();
    var first = new Stock.Line(a, true, 2);
    var second = new Stock.Line(b, true, 1);
    var file = new MockMultipartFile("file", "offer.pdf", "application/pdf", "%PDF-1.7".getBytes());
    assertThrows(Problem.class, () -> api.reserveAll(author, List.of(), "Клиент", null));
    assertThrows(Problem.class, () -> api.reserveAll(author, List.of(second, second), "Клиент", null));
    var shortage = assertThrows(Problem.class, () -> api.reserveAll(author,
        List.of(first, new Stock.Line(b, true, 2)), "Клиент", file));
    assertEquals(409, shortage.status);
    assertTrue(bookings(a).isEmpty());
    assertTrue(bookings(b).isEmpty());

    api.reserveAll(author, List.of(first, second), "Клиент", file);
    var x = bookings(a).getFirst();
    var y = bookings(b).getFirst();
    assertEquals(2, x.remaining());
    assertEquals(1, y.remaining());
    assertEquals(x.expires(), y.expires());
    assertEquals("offer.pdf", y.filename());
    assertEquals(1, db.queryForObject("select count(distinct file_id) from reservations where id in (?,?)",
        Integer.class, x.id(), y.id()));
    assertArrayEquals(file.getBytes(), api.download(author, x.id()).getBody());
    api.cancel(author, x.id());
    assertArrayEquals(file.getBytes(), api.download(manager(), y.id()).getBody());
    assertEquals(1, bookings(b).getFirst().remaining());
  }

  @Test void overlappingBatchesInOppositeOrderCannotSplitTheLastUnits() throws Exception {
    var a = new Stock.Line(create(1), true, 1);
    var b = new Stock.Line(create(1), true, 1);
    var requests = List.of(List.of(a, b), List.of(b, a));
    var people = List.of(manager(), manager());
    var barrier = new CyclicBarrier(2);
    try (var pool = Executors.newFixedThreadPool(2)) {
      var jobs = List.of(0, 1).stream().map(i -> pool.submit(() -> {
        barrier.await(10, TimeUnit.SECONDS);
        try {
          api.reserveAll(people.get(i), requests.get(i), "Клиент", null);
          return 200;
        } catch (Problem p) { return p.status; }
      })).toList();
      assertEquals(Set.of(200,409), Set.of(jobs.getFirst().get(), jobs.getLast().get()));
    }
    assertEquals(1, bookings(a.product()).size());
    assertEquals(1, bookings(b.product()).size());
    assertEquals(bookings(a.product()).getFirst().employee(), bookings(b.product()).getFirst().employee());
  }

  @Test void onlyOneCallerCanReserveLastUnit() throws Exception {
    UUID product = create(1);
    var barrier = new CyclicBarrier(2);
    var people = List.of(manager(), manager());
    try (var pool = Executors.newFixedThreadPool(2)) {
      var jobs = people.stream().map(auth -> pool.submit(() -> {
        barrier.await(10, TimeUnit.SECONDS);
        try {
          api.reserve(auth, product, true, 1, "Клиент", null);
          return 200;
        } catch (Problem p) { return p.status; }
      })).toList();
      assertEquals(Set.of(200,409), Set.of(jobs.getFirst().get(), jobs.getLast().get()));
    }
    assertEquals(1, bookings(product).size());
  }

  @Test void partialShipmentRetainsDeadlineAndOnlyUnshippedStockExpires() throws Exception {
    UUID product = create(3);
    String author = manager();
    String admin = login("admin");
    api.reserve(author, product, true, 3, "А", null);
    var b = bookings(product).getFirst();
    assertThrows(Problem.class, () -> api.move(admin, new WarehouseApi.Movement(product, true, -1, null)));
    assertThrows(Problem.class, () -> api.move(author, new WarehouseApi.Movement(product, true, -2, b.id())));
    api.move(admin, new WarehouseApi.Movement(product, true, -2, b.id()));
    var updated = bookings(product).getFirst();
    assertEquals(b.expires(), updated.expires());
    assertEquals(1, updated.remaining());
    assertThrows(Problem.class, () -> api.move(admin, new WarehouseApi.Movement(product, true, -2, b.id())));
    db.update("update reservations set expires=now()-interval '1 second' where id=?", b.id());
    assertTrue(bookings(product).isEmpty());
    assertThrows(Problem.class, () -> api.reserve(author, product, true, 2, "А", null));
    api.reserve(author, product, true, 1, "А", null);
    assertEquals(1, stock.items(false).stream().filter(i -> i.id().equals(product)).findFirst().orElseThrow().enclosedStock());
  }

  @Test void permissionsAndAttachments() throws Exception {
    UUID product = create(1);
    String author = manager(), colleague = manager(), admin = login("admin");
    var file = new MockMultipartFile("file", "КП.markd", "application/json",
        "{\"schemaVersion\":4,\"pages\":[{}]}".getBytes());
    api.reserve(author, product, true, 1, "Клиент", file);
    var id = bookings(product).getFirst().id();
    assertThrows(Problem.class, () -> api.download("", id));
    assertArrayEquals(file.getBytes(), api.download(colleague, id).getBody());
    assertThrows(Problem.class, () -> api.cancel(colleague, id));
    api.cancel(admin, id);
    assertTrue(bookings(product).isEmpty());
    var invalid = new MockMultipartFile("file","bad.pdf","application/pdf","text".getBytes());
    assertThrows(Problem.class, () -> api.reserve(author, product, true, 1, "Клиент", invalid));
    assertTrue(bookings(product).isEmpty());
    accounts.logout(author);
    assertThrows(Problem.class, () -> api.snapshot(author));
  }
}
