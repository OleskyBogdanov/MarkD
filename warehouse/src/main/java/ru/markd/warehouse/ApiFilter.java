package ru.markd.warehouse;

import java.io.IOException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.*;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

@Component
class ApiFilter extends HttpFilter {
  private final ObjectProvider<Accounts> accounts;
  // Leave JDBC connections for stock operations during bursts of expensive requests.
  private final Semaphore logins = new Semaphore(4, true);
  private final Semaphore loginQueue = new Semaphore(8);
  private final Semaphore files = new Semaphore(2);

  ApiFilter(ObjectProvider<Accounts> accounts) {
    this.accounts = accounts;
  }

  private boolean acquire(Semaphore slots) {
    if (slots.tryAcquire()) return true;
    if (slots != logins || !loginQueue.tryAcquire()) return false;
    // Wait before opening a transaction. Never tie up the whole servlet pool.
    try {
      return logins.tryAcquire(1, TimeUnit.SECONDS);
    } catch (InterruptedException interrupted) {
      Thread.currentThread().interrupt();
      return false;
    } finally {
      loginQueue.release();
    }
  }

  @Override
  protected void doFilter(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws IOException, ServletException {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    String path = request.getServletPath();
    boolean multipart = request.getContentType() != null
        && request.getContentType().regionMatches(true, 0, "multipart/", 0, 10);
    long length = request.getContentLengthLong();
    if (!multipart && length < 0 && request.getMethod().equals("POST") &&
        (request.getContentType() != null || request.getHeader("Transfer-Encoding") != null)) {
      response.sendError(411);
      return;
    }
    if (!multipart && length > 512 * 1024) {
      response.sendError(413);
      return;
    }
    if (multipart) {
      if (!path.equals("/api/reservations") && !path.equals("/api/specifications") && !path.equals("/api/offers/finish")) {
        response.sendError(415);
        return;
      }
      // Check before the servlet parses or spools the upload. Mutations recheck under a DB lock.
      try {
        accounts.getObject().require(request.getHeader("Authorization"), path.equals("/api/specifications"));
      } catch (Problem e) {
        response.sendError(e.status);
        return;
      } catch (org.springframework.dao.DataAccessException e) {
        response.sendError(503);
        return;
      }
    }
    // Both single and group bookings use FormData even without an attachment.
    boolean largeForm = multipart && (length < 0 || length > 64 * 1024);
    Semaphore slots = path.equals("/api/login") ? logins
        : largeForm || path.endsWith("/file") || path.startsWith("/api/specifications/") ? files : null;
    if (slots == null) {
      chain.doFilter(request, response);
      return;
    }
    if (!acquire(slots)) {
      response.setHeader("Retry-After", "2");
      response.sendError(429);
      return;
    }
    try {
      chain.doFilter(request, response);
    } finally {
      slots.release();
    }
  }
}
