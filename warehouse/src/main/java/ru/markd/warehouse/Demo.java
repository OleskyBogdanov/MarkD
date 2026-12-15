package ru.markd.warehouse;

import java.io.File;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Profile;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

@Component
@Profile("demo")
@Order(10)
class Demo implements ApplicationRunner {
  record Row(Product details, int openStock, int enclosedStock) {}

  private final Accounts accounts;
  private final Stock stock;
  private final ObjectMapper mapper;
  private final File file;
  private final String password;

  Demo(Accounts accounts, Stock stock, ObjectMapper mapper, @Value("${DEMO_FILE}") File file,
       @Value("${DEMO_PASSWORD}") String password) {
    this.accounts = accounts;
    this.stock = stock;
    this.mapper = mapper;
    this.file = file;
    this.password = password;
  }

  @Override
  @Transactional
  public void run(ApplicationArguments args) throws Exception {
    if (!stock.items(true).isEmpty()) return;
    var rows = mapper.readValue(file, Row[].class);
    UUID first = accounts.create("manager1", "Анна Смирнова", password, false);
    UUID second = accounts.create("manager2", "Иван Петров", password, false);
    UUID admin = accounts.all().stream().filter(Accounts.User::admin).findFirst().orElseThrow().id();
    for (Row row : rows) {
      UUID id = stock.save(row.details());
      if (row.openStock() > 0) stock.move(admin, id, false, row.openStock(), null);
      if (row.enclosedStock() > 0) stock.move(admin, id, true, row.enclosedStock(), null);
      if (row.details().model().equals("AD-20-R")) {
        stock.reserve(first, id, true, 1, "Демо · СтройМонтаж", null, null);
        stock.reserve(second, id, true, 1, "Демо · Энергия", null, null);
      }
    }
  }
}
