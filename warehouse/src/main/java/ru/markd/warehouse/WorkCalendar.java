package ru.markd.warehouse;

import java.time.*;
import java.util.*;
import org.springframework.stereotype.Component;

@Component
class WorkCalendar {
  // Federal five-day week. Sources and annual update procedure in README.
  private static final Map<Integer, Set<String>> DAYS_OFF = Map.of(
      2026, Set.of("01-09", "02-23", "03-09", "05-01", "05-11", "06-12", "11-04", "12-31"),
      2027, Set.of("02-22", "02-23", "03-08", "05-03", "05-10", "06-14", "11-04", "11-05", "12-31"));
  private static final Set<LocalDate> WORKING_WEEKENDS = Set.of(LocalDate.of(2027, 2, 20));

  boolean working(LocalDate date) {
    var holidays = DAYS_OFF.get(date.getYear());
    if (holidays == null) throw new Problem(503, "Обновите производственный календарь на " + date.getYear() + " год");
    if (WORKING_WEEKENDS.contains(date)) return true;
    return date.getDayOfWeek().getValue() <= 5 && date.getDayOfYear() > 8
        && !holidays.contains(date.toString().substring(5));
  }

  Instant deadline(Clock clock) {
    LocalDate date = LocalDate.now(clock);
    for (int days = 0; days < 3; date = date.plusDays(1)) {
      if (working(date)) days++;
    }
    return date.atStartOfDay(clock.getZone()).toInstant();
  }
}
