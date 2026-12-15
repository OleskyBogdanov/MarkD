package ru.markd.warehouse;

import java.io.IOException;
import java.net.URI;
import java.time.Duration;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import software.amazon.awssdk.auth.credentials.*;
import software.amazon.awssdk.core.exception.SdkException;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.*;

@RestController
@RequestMapping("/api/specifications")
public class Specifications implements AutoCloseable {
  private final Accounts accounts;
  private final SpecificationLinks links;
  private final JdbcTemplate db;
  private final S3Client s3;
  private final String bucket;

  Specifications(Accounts accounts, SpecificationLinks links, JdbcTemplate db, @Value("${S3_ENDPOINT:}") String endpoint,
      @Value("${S3_ACCESS_KEY:}") String access, @Value("${S3_SECRET_KEY:}") String secret,
      @Value("${S3_BUCKET:markd-specifications}") String bucket) {
    this.accounts = accounts;
    this.links = links;
    this.db = db;
    this.bucket = bucket;
    s3 = endpoint.isBlank() ? null : S3Client.builder()
        .endpointOverride(URI.create(endpoint)).region(Region.US_EAST_1).forcePathStyle(true)
        .credentialsProvider(StaticCredentialsProvider.create(AwsBasicCredentials.create(access, secret)))
        .overrideConfiguration(c -> c.apiCallTimeout(Duration.ofSeconds(15)))
        .serviceConfiguration(c -> c.chunkedEncodingEnabled(false)).build();
  }

  @Override public void close() {
    if (s3 != null) s3.close();
  }

  private static Problem unavailable() {
    return new Problem(503, "ТТХ недоступны. Проверьте подключение к хранилищу.");
  }

  private void ensureBucket() {
    try {
      s3.headBucket(b -> b.bucket(bucket));
    } catch (S3Exception e) {
      if (e.statusCode() != 404) throw e;
      try { s3.createBucket(b -> b.bucket(bucket)); }
      catch (BucketAlreadyOwnedByYouException ignored) { /* Another upload created it. */ }
    }
  }

  @PostMapping
  public Map<String,String> upload(@RequestHeader("Authorization") String auth,
      @RequestParam(required=false) UUID product, @RequestParam(required=false) Long version,
      @RequestParam MultipartFile file) throws IOException {
    accounts.require(auth, true);
    if (product != null) links.check(product, version);
    String filename = file.getOriginalFilename();
    if (filename == null || !filename.matches("(?i)[^/\\\\:\\p{Cntrl}]{1,180}\\.pdf") ||
        file.getSize() > 12 * 1024 * 1024)
      throw new Problem(400, "Выберите PDF до 12 МБ");
    byte[] bytes = file.getBytes();
    if (bytes.length < 8 || !new String(bytes, 0, 5, java.nio.charset.StandardCharsets.US_ASCII).equals("%PDF-"))
      throw new Problem(400, "Файл не является PDF");
    String hash = Digests.sha256(bytes);
    if (s3 == null) throw unavailable();
    try {
      ensureBucket();
      s3.putObject(b -> b.bucket(bucket).key(hash + ".pdf").contentType("application/pdf"), RequestBody.fromBytes(bytes));
    } catch (SdkException e) { throw unavailable(); }
    links.save(auth, product, version, hash, filename);
    return Map.of("digest", hash);
  }

  @GetMapping("/{product}/{hash}")
  public ResponseEntity<byte[]> download(@RequestHeader("Authorization") String auth,
      @PathVariable UUID product, @PathVariable String hash) {
    var user = accounts.require(auth, false);
    if (!hash.matches("[0-9a-f]{64}") || db.queryForList(
        "select id from products where id=? and specification=? and (? or not archived)",
        product, hash, user.admin()).isEmpty())
      throw new Problem(409, "ТТХ изменились. Обновите склад и повторите выбор.");
    if (s3 == null) throw unavailable();
    try (var stream = s3.getObject(b -> b.bucket(bucket).key(hash + ".pdf"))) {
      byte[] bytes = stream.readNBytes(12 * 1024 * 1024 + 1);
      if (bytes.length > 12 * 1024 * 1024 || !Digests.sha256(bytes).equals(hash)) throw unavailable();
      return ResponseEntity.ok().cacheControl(CacheControl.noStore()).contentType(MediaType.APPLICATION_PDF)
          .header("X-Content-Type-Options", "nosniff").body(bytes);
    } catch (SdkException | IOException e) { throw unavailable(); }
  }
}
