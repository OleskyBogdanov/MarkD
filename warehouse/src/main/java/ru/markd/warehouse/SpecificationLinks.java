package ru.markd.warehouse;

import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class SpecificationLinks {
  private final Accounts accounts;
  private final JdbcTemplate db;

  SpecificationLinks(Accounts accounts, JdbcTemplate db) {
    this.accounts = accounts;
    this.db = db;
  }

  void check(UUID product, Long version) {
    long current = db.queryForList("select version from products where id=?", Long.class, product)
        .stream().findFirst().orElseThrow(() -> new Problem(404, "Модель не найдена"));
    Problem.checkVersion(version, current);
  }

  // S3 is content-addressed. Only publish the link after the upload, without holding locks during I/O.
  @Transactional
  public void save(String auth, UUID product, Long version, String hash, String filename) {
    accounts.requireForWrite(auth, true);
    db.update("insert into specifications(digest,filename) values (?,?) on conflict do nothing", hash, filename);
    if (product != null && db.update("""
        update products set specification=?,version=version+1 where id=? and version=?
        """, hash, product, version) == 0) {
      throw new Problem(409, "Карточка уже изменена. Откройте её заново и проверьте ТТХ.");
    }
  }
}
