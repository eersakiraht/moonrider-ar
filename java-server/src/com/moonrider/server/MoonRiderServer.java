package com.moonrider.server;

import com.sun.net.httpserver.HttpServer;

import java.io.File;
import java.net.InetSocketAddress;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Moon Rider – Java backend server.
 *
 * Starts an HTTP server on http://localhost:3000 that
 *   1. serves the game (HTML, JavaScript, 3D models, sounds, hand-tracking model) from the game folder, and
 *   2. provides a REST API for scores, stored in an SQLite database (moonrider_scores.db).
 *
 * REST API (JSON):
 *   GET    /api/info                 server + database information
 *   POST   /api/scores               save a finished song
 *   GET    /api/scores?limit=50      most recent plays (newest first)
 *   GET    /api/scores/best?limit=50 best result per song / difficulty / mode
 *   DELETE /api/scores               delete all saved scores
 *
 * Run:  java -jar moonrider-server.jar [gameFolder] [port]
 *       (default game folder "../game", default port 3000)
 */
public class MoonRiderServer {

    public static void main(String[] args) throws Exception {
        File gameDir = new File(args.length > 0 ? args[0] : "../game").getCanonicalFile();
        int port = args.length > 1 ? Integer.parseInt(args[1]) : 3000;

        if (!new File(gameDir, "index.html").isFile()) {
            System.err.println("Game folder not found: " + gameDir);
            System.err.println("Usage: java -jar moonrider-server.jar <gameFolder> [port]");
            System.exit(1);
        }

        // MOONRIDER_DATA: folder for the database (Docker uses /app/data so scores survive restarts).
        String dataDir = envOr("MOONRIDER_DATA", System.getProperty("user.dir"));
        new File(dataDir).mkdirs();
        File dbFile = new File(dataDir, "moonrider_scores.db");
        ScoreDatabase db = new ScoreDatabase(dbFile);
        db.init();

        // Normally listen only on this computer (the browser needs "localhost" to allow the webcam).
        // Inside Docker MOONRIDER_HOST=0.0.0.0, so "docker run -p 3000:3000" can reach it.
        String host = envOr("MOONRIDER_HOST", "localhost");
        HttpServer server = HttpServer.create(new InetSocketAddress(host, port), 0);
        server.createContext("/api/", new ScoreApiHandler(db));
        server.createContext("/", new StaticFileHandler(gameDir));
        ExecutorService pool = Executors.newFixedThreadPool(8);
        server.setExecutor(pool);
        server.start();

        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            server.stop(0);
            pool.shutdown();
            db.close();
        }));

        String line = "--------------------------------------------------------------";
        System.out.println(line);
        System.out.println("  MOON RIDER - Java backend server is running");
        System.out.println(line);
        System.out.println("  Game:      http://localhost:" + port + "/");
        System.out.println("  Scores:    http://localhost:" + port + "/api/scores");
        System.out.println("  Game files: " + gameDir);
        System.out.println("  Database:  " + dbFile.getAbsolutePath() + " (SQLite)");
        System.out.println(line);
        System.out.println("  Open the game in Chrome or Edge. Press Ctrl+C to stop.");
    }

    private static String envOr(String name, String fallback) {
        String v = System.getenv(name);
        return v == null || v.trim().isEmpty() ? fallback : v.trim();
    }
}
