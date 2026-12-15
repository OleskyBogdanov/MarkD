package ru.markd.warehouse;

import java.util.UUID;
import jakarta.validation.constraints.*;

record Product(UUID id, @NotBlank @Size(max=120) String model,
               @NotBlank @Size(max=4096) String engineBrand, @NotBlank @Size(max=4096) String engineModel,
               String nominalPowerKw, String nominalPowerKva, String standbyPowerKw, String alternatorModel,
               String openDimensionsMm, String enclosedDimensionsMm, String openWeightKg,
               String enclosedWeightKg, String avrRating,
               @PositiveOrZero @Max(9007199254740991L) Long openPriceKopecks,
               @PositiveOrZero @Max(9007199254740991L) Long enclosedPriceKopecks,
               @PositiveOrZero @Max(9007199254740991L) Long avrPriceKopecks, boolean archived, Long version) {
  void validate() {
    if (openPriceKopecks == null && enclosedPriceKopecks == null)
      throw new Problem(400, "Укажите хотя бы одну цену");
    for (String value : new String[]{nominalPowerKw, nominalPowerKva, standbyPowerKw, alternatorModel,
        openDimensionsMm, enclosedDimensionsMm, openWeightKg, enclosedWeightKg, avrRating}) {
      if (value == null || value.length() > 4096) throw new Problem(400, "Проверьте характеристики ДГУ");
    }
  }
}
