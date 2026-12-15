FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /app
COPY pom.xml .
COPY src src
RUN mvn -B -ntp package
FROM eclipse-temurin:21-jre-alpine
RUN apk upgrade --no-cache
COPY --from=build /app/target/warehouse.jar /warehouse.jar
USER 10001
ENTRYPOINT ["java", "-jar", "/warehouse.jar"]
