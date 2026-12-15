package ru.markd.warehouse;

import java.util.Map;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

class Problem extends RuntimeException {
  final int status;
  static void checkVersion(Long expected, long actual) {
    if (expected == null) throw new Problem(409, "Нет версии записи. Обновите MarkD и откройте склад заново.");
    if (expected != actual) throw new Problem(409, "Запись уже изменена. Откройте её заново и проверьте данные.");
  }
  Problem(int status, String message) {
    super(message);
    this.status = status;
  }
}

@RestControllerAdvice
class Errors {
  @ExceptionHandler({org.springframework.dao.TransientDataAccessException.class,
      org.springframework.dao.DataAccessResourceFailureException.class,
      org.springframework.transaction.CannotCreateTransactionException.class})
  ResponseEntity<?> unavailable() {
    return problem(new Problem(503, "Склад временно недоступен. Проверьте данные перед повтором."));
  }

  @ExceptionHandler({org.springframework.web.bind.MethodArgumentNotValidException.class,
      org.springframework.http.converter.HttpMessageNotReadableException.class})
  ResponseEntity<?> invalid() {
    // Binding errors may contain rejected passwords or entire request bodies.
    return problem(new Problem(400, "Проверьте поля запроса"));
  }

  @ExceptionHandler(org.springframework.web.bind.MissingRequestHeaderException.class)
  ResponseEntity<?> missingHeader(org.springframework.web.bind.MissingRequestHeaderException e) {
    if ("Idempotency-Key".equalsIgnoreCase(e.getHeaderName()))
      return problem(new Problem(400, "Нет идентификатора операции. Обновите MarkD."));
    return problem(new Problem(401, "Войдите в склад"));
  }

  @ExceptionHandler(Problem.class)
  ResponseEntity<?> problem(Problem p) {
    return ResponseEntity.status(p.status).body(Map.of("message", p.getMessage()));
  }

  @ExceptionHandler(DuplicateKeyException.class)
  ResponseEntity<?> duplicate() {
    return problem(new Problem(409, "Такая модель или логин уже есть"));
  }
}
