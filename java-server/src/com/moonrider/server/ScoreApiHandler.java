package com.moonrider.server;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * REST API for scores (controller). Reads/writes JSON and calls the database layer.
 *
 *   GET    /api/info
 *   POST   /api/scores             body: {"songId", "songName", "artist", "difficulty", "characteristic",
 *                                         "mode", "score", "accuracy", "maxCombo", "beatsHit", "beatsMissed", "rank"}
 *   GET    /api/scores?limit=50
 *   GET    /api/scores/best?limit=50
 *   DELETE /api/scores
 */
public class ScoreApiHandler implements HttpHandler {
    private static final int MAX_BODY = 16 * 1024;
    private static final int MAX_LIMIT = 500;

    private final ScoreDatabase db;

    public ScoreApiHandler(ScoreDatabase db) {
        this.db = db;
    }

    @Override
    public void handle(HttpExchange ex) throws IOException {
        String method = ex.getRequestMethod();
        String path = ex.getRequestURI().getPath();
        try {
            if (path.equals("/api/info") && method.equals("GET")) {
                Map<String, Object> out = new LinkedHashMap<>();
                out.put("backend", "java");
                out.put("database", "sqlite");
                out.put("javaVersion", System.getProperty("java.version"));
                out.put("plays", db.countPlays());
                send(ex, 200, Json.write(out));
            } else if (path.equals("/api/scores") && method.equals("POST")) {
                saveScore(ex);
            } else if (path.equals("/api/scores") && method.equals("GET")) {
                send(ex, 200, Json.write(db.history(limit(ex))));
            } else if (path.equals("/api/scores/best") && method.equals("GET")) {
                send(ex, 200, Json.write(db.bestScores(limit(ex))));
            } else if (path.equals("/api/scores") && method.equals("DELETE")) {
                Map<String, Object> out = new LinkedHashMap<>();
                out.put("ok", true);
                out.put("deleted", db.clearAll());
                send(ex, 200, Json.write(out));
            } else {
                send(ex, 404, error("Unknown API call: " + method + " " + path));
            }
        } catch (IllegalArgumentException e) {
            send(ex, 400, error(e.getMessage()));
        } catch (Exception e) {
            System.err.println("[api] " + method + " " + path + " failed: " + e);
            send(ex, 500, error("Server error: " + e.getMessage()));
        }
    }

    /** POST /api/scores: validates the result, checks the previous best, saves it. */
    private void saveScore(HttpExchange ex) throws Exception {
        Object parsed = Json.parse(readBody(ex));
        if (!(parsed instanceof Map)) {
            throw new IllegalArgumentException("Expected a JSON object");
        }
        @SuppressWarnings("unchecked")
        Play play = Play.fromJson((Map<String, Object>) parsed);
        long previousBest = db.bestScore(play.songId, play.difficulty, play.mode);
        long id = db.insertPlay(play);

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ok", id >= 0);
        out.put("id", id);
        out.put("previousBest", previousBest);
        out.put("isNewBest", previousBest < 0 || play.score > previousBest);
        out.put("totalPlays", db.countPlays());
        System.out.println("[api] saved: " + play.songName + " | " + play.mode + " " + play.difficulty
                + " | score " + play.score + " | " + play.rank);
        send(ex, 200, Json.write(out));
    }

    private static int limit(HttpExchange ex) {
        String query = ex.getRequestURI().getQuery();
        if (query != null) {
            for (String part : query.split("&")) {
                if (part.startsWith("limit=")) {
                    try {
                        int n = Integer.parseInt(part.substring(6));
                        return Math.max(1, Math.min(n, MAX_LIMIT));
                    } catch (NumberFormatException ignored) {
                        // fall through to default
                    }
                }
            }
        }
        return 50;
    }

    private static String readBody(HttpExchange ex) throws IOException {
        try (InputStream in = ex.getRequestBody()) {
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[4096];
            int n;
            while ((n = in.read(chunk)) > 0) {
                buf.write(chunk, 0, n);
                if (buf.size() > MAX_BODY) {
                    throw new IllegalArgumentException("Request too large");
                }
            }
            return new String(buf.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static String error(String message) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ok", false);
        out.put("error", message);
        return Json.write(out);
    }

    private static void send(HttpExchange ex, int status, String json) throws IOException {
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        ex.getResponseHeaders().set("Cache-Control", "no-store");
        ex.sendResponseHeaders(status, bytes.length);
        try (OutputStream out = ex.getResponseBody()) {
            out.write(bytes);
        }
    }
}
