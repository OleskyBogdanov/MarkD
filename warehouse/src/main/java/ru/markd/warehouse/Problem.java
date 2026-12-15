package ru.markd.warehouse;

import java.util.Map;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

class Problem extends RuntimeException {
  final int status;
  Problem(int status, String message) {
    super(message);
    this.status = status;
  }
}

@RestControllerAdvice
class Errors {
  @ExceptionHandler(Problem.class)
  ResponseEntity<?> problem(Problem p) {
    return ResponseEntity.status(p.status).body(Map.of("message", p.getMessage()));
  }

  @ExceptionHandler(DuplicateKeyException.class)
  ResponseEntity<?> duplicate() {
    return problem(new Problem(409, "Такая модель или логин уже есть"));
  }
}
