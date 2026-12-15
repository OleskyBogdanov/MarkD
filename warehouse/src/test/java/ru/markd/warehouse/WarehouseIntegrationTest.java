package ru.markd.warehouse;

import java.util.*;
import java.util.concurrent.*;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.crypto.password.Pbkdf2PasswordEncoder;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
    "server.address=127.0.0.1",
    "spring.datasource.url=jdbc:postgresql://127.0.0.1:${WAREHOUSE_TEST_PORT}/warehouse_test",
    "ADMIN_PASSWORD=warehouse-test-admin"
})
@EnabledIfEnvironmentVariable(named="WAREHOUSE_TEST_PORT", matches="[0-9]+")
class WarehouseIntegrationTest {
  @Autowired Specifications specifications;
  @Autowired SpecificationLinks links;
  @Autowired Stock stock;
  @Autowired Accounts accounts;
  @Autowired WarehouseApi api;
  @Autowired History history;
  @Autowired Offers offers;
  @Autowired JdbcTemplate db;
  @Value("${local.server.port}") int port;

  private HttpResponse<String> post(String auth, String path, String json) throws Exception {
    return post(auth, path, json, UUID.randomUUID());
  }

  private HttpResponse<String> post(String auth, String path, String json, UUID key) throws Exception {
    try (var client = HttpClient.newHttpClient()) {
      var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/" + path))
          .header("Idempotency-Key", key.toString())
          .timeout(Duration.ofSeconds(10)).header("Authorization", auth).header("Content-Type", "application/json")
          .POST(HttpRequest.BodyPublishers.ofString(json)).build();
      return client.send(request, HttpResponse.BodyHandlers.ofString());
    }
  }

  private List<Integer> race(Callable<Integer> first, Callable<Integer> second) throws Exception {
    var barrier = new CyclicBarrier(2);
    try (var pool = Executors.newFixedThreadPool(2)) {
      var jobs = List.of(first, second).stream().map(action -> pool.submit(() -> {
        barrier.await(10, TimeUnit.SECONDS);
        return action.call();
      })).toList();
      return List.of(jobs.getFirst().get(15, TimeUnit.SECONDS), jobs.getLast().get(15, TimeUnit.SECONDS));
    }
  }

  @Test void simultaneousEditsCannotOverwriteTheWinner() throws Exception {
    var admin = login("admin");
    var id = create(1);
    String product = """
        {"id":"%s","model":"%s","engineBrand":"A","engineModel":"B","nominalPowerKw":"",
         "nominalPowerKva":"","standbyPowerKw":"","alternatorModel":"","openDimensionsMm":"",
         "enclosedDimensionsMm":"","openWeightKg":"","enclosedWeightKg":"","avrRating":"",
         "enclosedPriceKopecks":100,"archived":false,"version":0}
        """;
    var results = race(() -> post(admin, "products", product.formatted(id, "first")).statusCode(),
        () -> post(admin, "products", product.formatted(id, "second")).statusCode());
    assertEquals(List.of(200,409), results.stream().sorted().toList());
    assertEquals(results.getFirst() == 200 ? "first" : "second",
        db.queryForObject("select model from products where id=?", String.class, id));
    assertEquals(409, post(admin, "products", product.formatted(id, "old").replace(",\"version\":0", "")).statusCode());
  }

  @Test void staffEditsRejectStalePrivilegesAndRevokeSessions() throws Exception {
    var admin = login("admin");
    var token = manager();
    var user = accounts.require(token, false);
    var body = """
        {"id":"%s","login":"%s","name":"Edited","admin":true,"enabled":true,"version":0}
        """.formatted(user.id(), user.login());
    assertEquals(200, post(admin, "staff", body).statusCode());
    assertEquals(409, post(admin, "staff", body.replace("true", "false")).statusCode());
    assertEquals(401, assertThrows(Problem.class, () -> accounts.require(token, true)).status);
    assertTrue(accounts.require(login(user.login()), true).admin());
  }

  @Test void saltsDifferAndOnlyValidLoginUpgradesOldHashes() throws Exception {
    var user = accounts.require(manager(), false);
    var sql = "select password_hash from staff where id=?";
    var hash = db.queryForObject(sql, String.class, user.id());
    assertTrue(hash.startsWith("{pbkdf2-sha256-600000}"));
    assertNotEquals(db.queryForObject("select password_hash from staff where login='admin'", String.class), hash);
    var legacy = Pbkdf2PasswordEncoder.defaultsForSpringSecurity_v5_8().encode("warehouse-test-admin");
    db.update("update staff set password_hash=? where id=?", legacy, user.id());
    assertThrows(Problem.class, () -> accounts.login(new Accounts.Login(user.login(), "wrong")));
    assertEquals(legacy, db.queryForObject(sql, String.class, user.id()));
    assertEquals(List.of(200,200), race(() -> { login(user.login()); return 200; },
        () -> { login(user.login()); return 200; }));
    assertTrue(db.queryForObject(sql, String.class, user.id()).startsWith("{pbkdf2-sha256-600000}"));
  }

  @Test void rehashingPreservesExistingPasswordsButNewPasswordsRequireTwelveCharacters() {
    var user = accounts.require(manager(), false);
    var old = new Accounts.Login(user.login(), "old-pass");
    var legacy = Pbkdf2PasswordEncoder.defaultsForSpringSecurity_v5_8().encode(old.password());
    db.update("update staff set password_hash=? where id=?", legacy, user.id());
    var sql = "select password_hash from staff where id=?";
    assertEquals(401, assertThrows(Problem.class,
        () -> accounts.login(new Accounts.Login(user.login(), "not-it"))).status);
    assertEquals(legacy, db.queryForObject(sql, String.class, user.id()));
    assertNotNull(accounts.login(old).get("token"));
    var upgraded = db.queryForObject(sql, String.class, user.id());
    assertTrue(upgraded.startsWith("{pbkdf2-sha256-600000}"));
    assertNotNull(accounts.login(old).get("token"));
    var admin = login("admin");
    var create = new Accounts.Account(null, "short-new", "Test", old.password(), false, true, null);
    var change = new Accounts.Account(user.id(), user.login(), user.name(), old.password(), false, true, user.version());
    assertEquals(400, assertThrows(Problem.class, () -> accounts.save(admin, create)).status);
    assertEquals(400, assertThrows(Problem.class, () -> accounts.save(admin, change)).status);
    assertEquals(upgraded, db.queryForObject(sql, String.class, user.id()));
  }

  @Test void loginThrottlesNormalizedNames() {
    var login = UUID.randomUUID().toString();
    for (int i = 0; i < 5; i++)
      assertEquals(401, assertThrows(Problem.class, () -> login(login)).status);
    assertEquals(429, assertThrows(Problem.class, () -> login(" " + login.toUpperCase(Locale.ROOT))).status);
  }

  @Test void apiUsesRestrictedDatabaseRole() {
    assertEquals("warehouse_api", db.queryForObject("select current_user", String.class));
    assertFalse(db.queryForObject("""
        select rolsuper or rolcreatedb or rolcreaterole or has_schema_privilege('public','create')
          or has_table_privilege('movements','delete') or has_table_privilege('stock_requests','update')
        from pg_roles where rolname=current_user
        """, Boolean.class));
  }

  @Test void inventoryOverflowIsRejectedWithoutCommittingRequest() throws Exception {
    var admin = login("admin");
    var id = create(1);
    db.update("update products set enclosed=? where id=?", Integer.MAX_VALUE, id);
    var key = UUID.randomUUID();
    var response = post(admin, "movements",
        "{\"product\":\"" + id + "\",\"enclosed\":true,\"delta\":1}", key);
    assertEquals(409, response.statusCode());
    assertEquals(Integer.MAX_VALUE, db.queryForObject("select enclosed from products where id=?", Integer.class, id));
    assertEquals(0, db.queryForObject("select count(*) from stock_requests where request_id=?", Integer.class, key));
  }

  @Test void sessionTokenIsHashedAndExpiryIsEnforcedForWrites() {
    var auth = manager();
    var id = accounts.require(auth, false).id();
    var token = auth.substring(7);
    var stored = db.queryForObject("select token_hash from sessions where employee=?", String.class, id);
    assertEquals(Digests.sha256(token.getBytes(java.nio.charset.StandardCharsets.UTF_8)), stored);
    db.update("update sessions set expires=now()-interval '1 second' where employee=?", id);
    assertEquals(401, assertThrows(Problem.class, () -> api.snapshot(auth)).status);
    assertEquals(401, assertThrows(Problem.class, () -> api.cancel(auth, UUID.randomUUID())).status);
  }

  @Test void oversizedBatchDoesNotClaimKey() {
    var user = manager();
    var key = UUID.randomUUID();
    var lines = java.util.stream.Stream.generate(() -> new Stock.Line(UUID.randomUUID(), true, 1))
        .limit(501).toList();
    assertEquals(413, assertThrows(Problem.class, () -> api.reserveAll(user, key, lines, "A", null)).status);
    assertEquals(0, db.queryForObject("select count(*) from stock_requests where request_id=?", Integer.class, key));
  }

  @Test void credentialsAreNotReflectedOrCached() throws Exception {
    String secret = "sample-secret".repeat(25);
    var invalid = post("Bearer unused", "login", "{\"login\":\"admin\",\"password\":\"" + secret + "\"}");
    assertEquals(400, invalid.statusCode());
    assertFalse(invalid.body().contains(secret));
    var result = post("Bearer unused", "login", "{\"login\":\"admin\",\"password\":\"warehouse-test-admin\"}");
    assertEquals(200, result.statusCode());
    assertEquals("no-store", result.headers().firstValue("Cache-Control").orElse(""));
    assertFalse(result.body().contains("password"));
    var bad = post("Bearer unused", "login", "{\"login\":\"nonexistent\",\"password\":\"wrong\"}");
    assertEquals(401, bad.statusCode());
  }

  @Test void uploadPermissionsAreCheckedBeforeFormValidation() throws Exception {
    try (var client = HttpClient.newHttpClient()) {
      var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/specifications"))
          .timeout(Duration.ofSeconds(10)).header("Content-Type", "multipart/form-data; boundary=example")
          .POST(HttpRequest.BodyPublishers.ofString("--example--\r\n"));
      assertEquals(401, client.send(request.build(), HttpResponse.BodyHandlers.discarding()).statusCode());
      assertEquals(403, client.send(request.header("Authorization", manager()).build(),
          HttpResponse.BodyHandlers.discarding()).statusCode());
    }
  }

  @Test void regularEmployeeSnapshotContainsNoCredentialsOrStaffList() throws Exception {
    String auth = manager();
    try (var client = HttpClient.newHttpClient()) {
      var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/stock"))
          .timeout(Duration.ofSeconds(10)).header("Authorization", auth).GET().build();
      var response = client.send(request, HttpResponse.BodyHandlers.ofString());
      assertEquals(200, response.statusCode());
      assertEquals("no-store", response.headers().firstValue("Cache-Control").orElse(""));
      assertTrue(response.body().contains("\"staff\":[]"));
      assertFalse(response.body().contains("password"));
      assertFalse(response.body().contains(auth.substring(7)));
    }
  }

  @Test void duplicateDeliveriesApplyOnceWhileSeparateReceiptsAddUp() throws Exception {
    var admin = login("admin");
    var product = create(1);
    String body = """
        {"product":"%s","enclosed":true,"delta":3}
        """.formatted(product);
    var key = UUID.randomUUID();
    Callable<Integer> same = () -> post(admin, "movements", body, key).statusCode();
    assertEquals(List.of(200,200), race(same, same));
    var sql = "select enclosed from products where id=?";
    assertEquals(4, db.queryForObject(sql, Integer.class, product));
    assertEquals(409, post(admin, "movements", body.replace(":3", ":2"), key).statusCode());
    Callable<Integer> different = () -> post(admin, "movements", body).statusCode();
    assertEquals(List.of(200,200), race(different, different));
    assertEquals(10, db.queryForObject(sql, Integer.class, product));
    assertEquals(4, db.queryForObject("select count(*) from movements where product=?", Integer.class, product));
  }

  @Test void competingSpecificationLinksRollBackLosingMetadata() throws Exception {
    var admin = login("admin");
    var product = create(1);
    var hashes = List.of("b".repeat(64), "c".repeat(64));
    var jobs = hashes.stream().<Callable<Integer>>map(hash -> () -> {
      try {
        links.save(admin, product, 0L, hash, "spec.pdf");
        return 200;
      } catch (Problem p) { return p.status; }
    }).toList();
    var results = race(jobs.getFirst(), jobs.getLast());
    assertEquals(List.of(200,409), results.stream().sorted().toList());
    assertEquals(hashes.get(results.indexOf(200)),
        db.queryForObject("select specification from products where id=?", String.class, product));
    assertEquals(0, db.queryForObject("select count(*) from specifications where digest=?", Integer.class,
        hashes.get(results.indexOf(409))));
  }

  @Test void retryAfterRollbackAndSimultaneousShipment() throws Exception {
    var admin = login("admin");
    var author = manager();
    var product = create(1);
    var key = UUID.randomUUID();
    assertEquals(409, assertThrows(Problem.class,
        () -> api.reserve(author, key, product, true, 2, "А", null)).status);
    api.move(admin, UUID.randomUUID(), new WarehouseApi.Movement(product, true, 1, null));
    Callable<Integer> reserve = () -> {
      api.reserve(author, key, product, true, 2, "А", null);
      return 200;
    };
    assertEquals(List.of(200, 200), race(reserve, reserve));
    assertEquals(1, bookings(product).size());
    var booking = bookings(product).getFirst();
    String body = """
        {"product":"%s","enclosed":true,"delta":-2,"reservation":"%s"}
        """.formatted(product, booking.id());
    Callable<Integer> ship = () -> post(admin, "movements", body).statusCode();
    assertEquals(List.of(200,409), race(ship, ship).stream().sorted().toList());
    assertTrue(bookings(product).isEmpty());
    assertEquals(0, db.queryForObject("select enclosed from products where id=?", Integer.class, product));
    assertEquals(1, db.queryForObject("select count(*) from movements where reservation=?", Integer.class, booking.id()));
  }

  @Test void passwordChangeInvalidatesConcurrentLoginAndExistingSessions() throws Exception {
    var admin = login("admin");
    var before = manager();
    var user = accounts.require(before, false);
    var tokens = new ConcurrentLinkedQueue<String>();
    var body = """
        {"id":"%s","login":"%s","name":"Edited","admin":false,"enabled":true,"version":0,
         "password":"new-private-password"}
        """.formatted(user.id(), user.login());
    var results = race(() -> {
      try { tokens.add(login(user.login())); return 200; }
      catch (Problem p) { return p.status; }
    }, () -> post(admin, "staff", body).statusCode());
    assertEquals(200, results.getLast());
    assertTrue(Set.of(200,401).contains(results.getFirst()));
    tokens.add(before);
    for (String token : tokens)
      assertEquals(401, assertThrows(Problem.class, () -> accounts.require(token, false)).status);
    assertEquals(401, assertThrows(Problem.class, () -> login(user.login())).status);
    assertNotNull(accounts.login(new Accounts.Login(user.login(), "new-private-password")).get("token"));
  }

  private String login(String login) {
    return "Bearer " + accounts.login(new Accounts.Login(login, "warehouse-test-admin")).get("token");
  }

  @Test void historyTracksPartialShipmentsAndWhoReleasedTheRest() throws Exception {
    var admin = login("admin");
    var manager = manager();
    var product = create(8);
    String model = db.queryForObject("select model from products where id=?", String.class, product);
    var key = UUID.randomUUID();
    api.reserve(manager, key, product, true, 5, "Клиент", null);
    api.reserve(manager, key, product, true, 5, "Клиент", null);
    var id = bookings(product).getFirst().id();
    api.move(admin, UUID.randomUUID(), new WarehouseApi.Movement(product, true, -2, id));
    api.cancel(admin, id);
    var rows = history.list(manager, new History.Query(null, "all", model)).events();
    assertEquals(List.of("cancel","shipment","reservation","receipt"), rows.stream().map(History.Event::kind).toList());
    assertEquals(List.of(3,2,5,8), rows.stream().map(History.Event::quantity).toList());
    assertEquals(accounts.require(admin, true).name(), rows.getFirst().employee());
    assertEquals("Клиент", rows.get(1).client());
    assertEquals("Тест", rows.get(2).employee());
    var before = new History.Cursor(rows.get(1).occurred(), rows.get(1).key());
    assertEquals(rows.subList(2, 4), history.list(admin, new History.Query(before, "all", model)).events());
    assertEquals(1, history.list(manager, new History.Query(null, "shipment", model)).events().size());
    assertEquals(401, post("bad", "history", "{\"kind\":\"all\",\"search\":\"\"}").statusCode());
    assertEquals(200, post(manager, "history", "{\"kind\":\"all\",\"search\":\"\"}").statusCode());
    api.reserve(manager, UUID.randomUUID(), product, true, 1, "Другой", null);
    db.update("update reservations set expires=now() where product=? and cancelled is null", product);
    assertEquals(1, history.list(manager, new History.Query(null, "expiry", model)).events().size());
  }

  @Test void discountAlertsAreIdempotentAndPrivateToEachAdministrator() throws Exception {
    var manager = manager();
    var admin = login("admin");
    var other = UUID.randomUUID().toString();
    accounts.create(other, "Второй", "warehouse-test-admin", true);
    var second = login(other);
    var key = UUID.randomUUID();
    var path = "discount-alerts";
    var body = "{\"basisPoints\":625}";
    assertEquals(400, post(manager, path, "{\"basisPoints\":500}").statusCode());
    assertEquals(200, post(admin, path, body).statusCode());
    assertEquals(List.of(), api.snapshot(admin).get("discountAlerts"));
    assertEquals(List.of(200,200), race(() -> post(manager, path, body, key).statusCode(),
        () -> post(manager, path, body, key).statusCode()));
    assertEquals(List.of(), api.snapshot(manager).get("discountAlerts"));
    var alerts = (List<?>) api.snapshot(admin).get("discountAlerts");
    assertEquals(1, alerts.size());
    var alert = (WarehouseApi.DiscountAlert)alerts.getFirst();
    assertEquals(625, alert.basisPoints());
    assertEquals("Тест", alert.manager());
    String read = path + "/" + alert.id() + "/read";
    assertEquals(403, post(manager, read, "{}").statusCode());
    assertEquals(200, post(admin, read, "{}").statusCode());
    assertEquals(List.of(), api.snapshot(admin).get("discountAlerts"));
    assertEquals(alerts, api.snapshot(second).get("discountAlerts"));
  }

  @Test
  void newAccountRespectsAccessFlagUntilReenabled() {
    var admin = login("admin");
    var name = UUID.randomUUID().toString();
    accounts.save(admin, new Accounts.Account(null, name, "Тест", "warehouse-test-admin", false, false, null));
    var employee = accounts.all().stream().filter(u -> u.login().equals(name)).findFirst().orElseThrow();
    assertFalse(employee.enabled());
    assertEquals(401, assertThrows(Problem.class, () -> login(name)).status);
    accounts.save(admin, new Accounts.Account(employee.id(), name, "Тест", "", false, true, employee.version()));
    assertEquals(employee.id(), accounts.require(login(name), false).id());
  }

  private Offers.Start offer(UUID product, int quantity) {
    var model = db.queryForObject("select model from products where id=?",String.class,product);
    return new Offers.Start(List.of(new Offers.Line(product,model,true,quantity,100,null,500,95)));
  }

  private MockMultipartFile pdf(String code) {
    return new MockMultipartFile("file","КП.pdf","application/pdf",("%PDF-1.7 " + code).getBytes());
  }

  @Test void offerArchiveChecksIdentityPricingAndOriginalBytes() throws Exception {
    var auth = manager();
    var other = manager();
    var admin = login("admin");
    var item = create(3);
    var input = offer(item,2);
    var key = UUID.randomUUID();
    var code = offers.start(auth,key,input).code();
    assertTrue(code.matches(Offers.CODE));
    assertEquals(code, offers.start(auth,key,input).code());
    assertThrows(Problem.class, () -> offers.start(auth,key,offer(item,1)));
    var query = new Offers.Query(null,code);
    assertTrue(offers.history(admin,query).offers().isEmpty());
    var file = pdf(code);
    assertThrows(Problem.class, () -> offers.finish(other,code,file));
    offers.finish(auth,code,file);
    offers.finish(auth,code,file);
    assertThrows(Problem.class, () -> offers.finish(auth,code,pdf("other")));
    assertArrayEquals(file.getBytes(),offers.download(auth,code).getBody());
    assertEquals(404,assertThrows(Problem.class, () -> offers.download(other,code)).status);
    assertArrayEquals(file.getBytes(),offers.download(admin,code).getBody());
    assertEquals(input.lines(),offers.history(auth,query).offers().getFirst().lines());
    assertTrue(offers.history(other,query).offers().isEmpty());
    assertEquals(input.lines(),offers.history(admin,query).offers().getFirst().lines());
    assertThrows(Problem.class, () -> offers.lookup(other,new Offers.Lookup(code,null)));
    var lookup = new Offers.Lookup(null,Digests.sha256(file.getBytes()));
    assertEquals(code, offers.lookup(other,lookup).code());
    assertThrows(Problem.class, () -> offers.lookup(auth,new Offers.Lookup(null,"0".repeat(64))));
    var wrong = new Offers.Line(item,input.lines().getFirst().model(),true,1,100,null,500,94);
    assertThrows(Problem.class, () -> offers.start(auth,UUID.randomUUID(),new Offers.Start(List.of(wrong))));
    String body = """
        {"lines":[{"product":"%s","model":"%s","enclosed":true,"quantity":1,"base":100,"discountBps":501,"price":95}]}
        """.formatted(item,wrong.model());
    assertEquals(400,post(auth,"offers/start",body).statusCode());
    assertEquals(200,post(auth,"offers/start",body.replace("501","500")).statusCode());
  }

  @Test void personalOfferHistoryFiltersBeforePagingEvenForIdenticalNames() throws Exception {
    var author = manager();
    var colleague = manager();
    var admin = login("admin");
    var input = offer(create(1),1);
    String model = input.lines().getFirst().model();
    var own = new ArrayList<String>();
    for (int i=0;i<22;i++) {
      var auth = i==5 ? colleague : author;
      var code = offers.start(auth,UUID.randomUUID(),input).code();
      offers.finish(auth,code,pdf(code));
      if (auth.equals(author)) own.add(code);
    }
    var all = new Offers.Query(null,"");
    var page = offers.history(author,all);
    assertTrue(page.more());
    assertEquals(20,page.offers().size());
    assertTrue(page.offers().stream().allMatch(row -> own.contains(row.code())));
    var last = page.offers().getLast();
    var next = offers.history(author,new Offers.Query(new Offers.Cursor(last.created(),last.code()),model));
    assertFalse(next.more());
    assertEquals(List.of(own.getFirst()),next.offers().stream().map(Offers.Offer::code).toList());
    var theirs = offers.history(colleague,all);
    assertEquals(1,theirs.offers().size());
    var code = theirs.offers().getFirst().code();
    assertTrue(offers.history(author,new Offers.Query(null,code)).offers().isEmpty());
    assertTrue(offers.history(admin,new Offers.Query(null,model)).offers().stream().anyMatch(row -> row.code().equals(code)));
  }

  @Test void concurrentOfferNumbersAndReservations() throws Exception {
    var auth = manager();
    var item = create(5);
    var input = offer(item,1);
    var codes = ConcurrentHashMap.<String>newKeySet();
    Callable<Integer> start = () -> codes.add(offers.start(auth,UUID.randomUUID(),input).code()) ? 1 : 0;
    assertEquals(List.of(1,1),race(start,start));
    var code = codes.iterator().next();
    offers.finish(auth,code,pdf(code));
    var request = new Offers.Booking(new Offers.Lookup(code,null),"Компания");
    Callable<Integer> reserve = () -> {
      try { offers.reserve(auth,UUID.randomUUID(),request); return 200; }
      catch (Problem e) { return e.status; }
    };
    assertEquals(List.of(200,409),race(reserve,reserve).stream().sorted().toList());
    var row = bookings(item).getFirst();
    assertEquals(code,row.offerCode());
    assertArrayEquals(pdf(code).getBytes(),api.download(auth,row.id()).getBody());
    api.cancel(auth,row.id());
    var key = UUID.randomUUID();
    offers.reserve(auth,key,request);
    offers.reserve(auth,key,request);
    assertEquals(1,bookings(item).size());
    api.move(login("admin"),UUID.randomUUID(),new WarehouseApi.Movement(item,true,-1,bookings(item).getFirst().id()));
    assertEquals(409,reserve.call());
  }

  @Test void insufficientOfferStockRollsBackWholeGroup() throws Exception {
    var auth = manager();
    var first = create(5);
    var second = create(1);
    var a = offer(first,2).lines().getFirst();
    var b = offer(second,2).lines().getFirst();
    var code = offers.start(auth,UUID.randomUUID(),new Offers.Start(List.of(a,b,a))).code();
    offers.finish(auth,code,pdf(code));
    var request = new Offers.Booking(new Offers.Lookup(code,null),"Компания");
    var key = UUID.randomUUID();
    assertThrows(Problem.class, () -> offers.reserve(auth,key,request));
    assertTrue(bookings(first).isEmpty());
    stock.move(accounts.require(login("admin"),true).id(),second,true,1,null);
    offers.reserve(auth,key,request);
    assertEquals(4,bookings(first).getFirst().quantity());
    assertEquals(2,bookings(second).getFirst().quantity());
  }

  @Test void renameCannotSilentlyReserveAnotherModel() throws Exception {
    var auth = manager();
    var item = create(3);
    var input = offer(item,1);
    var code = offers.start(auth,UUID.randomUUID(),input).code();
    offers.finish(auth,code,pdf(code));
    db.update("update products set model='renamed-'||id where id=?",item);
    var lookup = new Offers.Lookup(code,null);
    assertEquals(input.lines(),offers.lookup(auth,lookup).lines());
    assertThrows(Problem.class, () -> offers.reserve(auth,UUID.randomUUID(),new Offers.Booking(lookup,"Компания")));
    assertTrue(bookings(item).isEmpty());
  }

  private UUID create(int quantity) {
    var id = stock.save(new Product(null, "test-" + UUID.randomUUID(), "A", "B",
        "", "", "", "", "", "", "", "", "", null, 100L, null, false, null));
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
    assertEquals(403, assertThrows(Problem.class, () -> specifications.upload(user, product, 0L, invalid)).status);
    assertEquals(400, assertThrows(Problem.class, () -> specifications.upload(login("admin"), product, 0L, invalid)).status);
    assertEquals(401, assertThrows(Problem.class, () -> specifications.download("Bearer bad", product, "a".repeat(64))).status);
    assertEquals(409, assertThrows(Problem.class, () -> specifications.download(user, product, "a".repeat(64))).status);
  }

  @Test void multiModelReservationIsAtomicAndSharesOneFile() throws Exception {
    UUID a = create(3), b = create(1);
    var author = manager();
    var first = new Stock.Line(a, true, 2);
    var second = new Stock.Line(b, true, 1);
    var file = new MockMultipartFile("file", "offer.pdf", "application/pdf", "%PDF-1.7".getBytes());
    assertThrows(Problem.class, () -> api.reserveAll(author, UUID.randomUUID(), List.of(), "Клиент", null));
    assertThrows(Problem.class, () -> api.reserveAll(author, UUID.randomUUID(), List.of(second, second), "Клиент", null));
    var shortage = assertThrows(Problem.class, () -> api.reserveAll(author, UUID.randomUUID(),
        List.of(first, new Stock.Line(b, true, 2)), "Клиент", file));
    assertEquals(409, shortage.status);
    assertTrue(bookings(a).isEmpty());
    assertTrue(bookings(b).isEmpty());

    api.reserveAll(author, UUID.randomUUID(), List.of(first, second), "Клиент", file);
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
          api.reserveAll(people.get(i), UUID.randomUUID(), requests.get(i), "Клиент", null);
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
          api.reserve(auth, UUID.randomUUID(), product, true, 1, "Клиент", null);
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
    api.reserve(author, UUID.randomUUID(), product, true, 3, "А", null);
    var b = bookings(product).getFirst();
    assertThrows(Problem.class, () -> api.move(admin, UUID.randomUUID(), new WarehouseApi.Movement(product, true, -1, null)));
    assertThrows(Problem.class, () -> api.move(author, UUID.randomUUID(), new WarehouseApi.Movement(product, true, -2, b.id())));
    api.move(admin, UUID.randomUUID(), new WarehouseApi.Movement(product, true, -2, b.id()));
    var updated = bookings(product).getFirst();
    assertEquals(b.expires(), updated.expires());
    assertEquals(1, updated.remaining());
    assertThrows(Problem.class, () -> api.move(admin, UUID.randomUUID(), new WarehouseApi.Movement(product, true, -2, b.id())));
    db.update("update reservations set expires=now()-interval '1 second' where id=?", b.id());
    assertTrue(bookings(product).isEmpty());
    assertThrows(Problem.class, () -> api.reserve(author, UUID.randomUUID(), product, true, 2, "А", null));
    api.reserve(author, UUID.randomUUID(), product, true, 1, "А", null);
    assertEquals(1, stock.items(false).stream().filter(i -> i.id().equals(product)).findFirst().orElseThrow().enclosedStock());
  }

  @Test void permissionsAndAttachments() throws Exception {
    UUID product = create(1);
    String author = manager(), colleague = manager(), admin = login("admin");
    var file = new MockMultipartFile("file", "КП.markd", "application/json",
        "{\"schemaVersion\":4,\"pages\":[{}]}".getBytes());
    api.reserve(author, UUID.randomUUID(), product, true, 1, "Клиент", file);
    var id = bookings(product).getFirst().id();
    assertThrows(Problem.class, () -> api.download("", id));
    assertArrayEquals(file.getBytes(), api.download(colleague, id).getBody());
    assertThrows(Problem.class, () -> api.cancel(colleague, id));
    api.cancel(admin, id);
    assertTrue(bookings(product).isEmpty());
    var invalid = new MockMultipartFile("file","bad.pdf","application/pdf","text".getBytes());
    assertThrows(Problem.class, () -> api.reserve(author, UUID.randomUUID(), product, true, 1, "Клиент", invalid));
    assertTrue(bookings(product).isEmpty());
    accounts.logout(author);
    assertThrows(Problem.class, () -> api.snapshot(author));
  }
}
