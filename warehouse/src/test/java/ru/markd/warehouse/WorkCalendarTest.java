package ru.markd.warehouse;

import java.time.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class WorkCalendarTest {
  private final WorkCalendar calendar = new WorkCalendar();

  private void check(String start, String lastDay) {
    var zone = ZoneId.of("Europe/Moscow");
    Clock clock = Clock.fixed(LocalDate.parse(start).atTime(16, 45).atZone(zone).toInstant(), zone);
    assertEquals(LocalDate.parse(lastDay).plusDays(1).atStartOfDay(zone).toInstant(), calendar.deadline(clock));
  }

  @Test void includesOpeningDayAndSkipsWeekends() {
    check("2026-12-18", "2026-12-22");
    check("2026-12-19", "2026-12-23");
  }

  @Test void holidaysAndTransfers() {
    check("2026-12-30", "2027-01-12");
    check("2027-02-18", "2027-02-20");
    check("2027-02-20", "2027-02-25");
    check("2027-11-03", "2027-11-09");
    check("2026-05-08", "2026-05-13");
  }

  @Test void unconfiguredYearDoesNotInventADeadline() {
    assertThrows(Problem.class, () -> calendar.working(LocalDate.of(2028, 1, 10)));
  }
}
