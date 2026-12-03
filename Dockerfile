# Moon Rider AR - Docker image
# Packs the Java backend (moonrider-server.jar + SQLite JDBC) together with the game files.
#
#   docker build -t moonrider-ar .
#   docker run -p 3000:3000 -v moonrider-data:/app/data moonrider-ar
#   then open http://localhost:3000 in Chrome or Edge
#
# Ready-made image (built by GitHub Actions): ghcr.io/eersakiraht/moonrider-ar

FROM eclipse-temurin:17-jre

LABEL org.opencontainers.image.title="Moon Rider AR" \
      org.opencontainers.image.description="Webcam AR rhythm game (based on Moon Rider by Supermedium) with a Java + SQLite backend" \
      org.opencontainers.image.source="https://github.com/eersakiraht/moonrider-ar" \
      org.opencontainers.image.licenses="MIT"

WORKDIR /app

# Java backend: the jar finds the SQLite driver through its manifest (Class-Path: lib/...).
COPY java-server/moonrider-server.jar /app/moonrider-server.jar
COPY java-server/lib/ /app/lib/

# Game files served by the Java server.
COPY game/index.html /app/game/index.html
COPY game/build/ /app/game/build/
COPY game/assets/ /app/game/assets/
COPY game/vendor/ /app/game/vendor/

# Listen on all interfaces inside the container; keep the SQLite database in a volume.
ENV MOONRIDER_HOST=0.0.0.0 \
    MOONRIDER_DATA=/app/data
VOLUME /app/data

EXPOSE 3000

CMD ["java", "-jar", "/app/moonrider-server.jar", "/app/game", "3000"]
