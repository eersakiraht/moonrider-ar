package com.moonrider.server;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;

import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.HashMap;
import java.util.Map;

/**
 * Serves the game files (index.html, JavaScript, 3D models, sounds, hand-tracking model) to the browser.
 */
public class StaticFileHandler implements HttpHandler {
    private static final Map<String, String> MIME = new HashMap<>();

    static {
        MIME.put("html", "text/html; charset=utf-8");
        MIME.put("js", "text/javascript; charset=utf-8");
        MIME.put("css", "text/css; charset=utf-8");
        MIME.put("json", "application/json; charset=utf-8");
        MIME.put("png", "image/png");
        MIME.put("jpg", "image/jpeg");
        MIME.put("jpeg", "image/jpeg");
        MIME.put("gif", "image/gif");
        MIME.put("svg", "image/svg+xml");
        MIME.put("ico", "image/x-icon");
        MIME.put("wasm", "application/wasm");
        MIME.put("mjs", "text/javascript; charset=utf-8"); // JavaScript modules (MediaPipe Tasks)
        MIME.put("mp3", "audio/mpeg");
        MIME.put("ogg", "audio/ogg");
        MIME.put("wav", "audio/wav");
        MIME.put("woff", "font/woff");
        MIME.put("woff2", "font/woff2");
        MIME.put("ttf", "font/ttf");
        MIME.put("obj", "text/plain; charset=utf-8");
        MIME.put("txt", "text/plain; charset=utf-8");
    }

    private final File root;
    private final String rootPath;

    public StaticFileHandler(File root) throws IOException {
        this.root = root.getCanonicalFile();
        this.rootPath = this.root.getPath() + File.separator;
    }

    @Override
    public void handle(HttpExchange ex) throws IOException {
        try {
            if (!ex.getRequestMethod().equals("GET") && !ex.getRequestMethod().equals("HEAD")) {
                sendText(ex, 405, "Method not allowed");
                return;
            }
            String path = URLDecoder.decode(ex.getRequestURI().getPath(), StandardCharsets.UTF_8.name());
            if (path.endsWith("/")) {
                path += "index.html";
            }
            File file = new File(root, path).getCanonicalFile();
            // Never serve anything outside the game folder (blocks "../" tricks) or the source tooling.
            if (!file.getPath().startsWith(rootPath) || path.startsWith("/node_modules")) {
                sendText(ex, 403, "Forbidden");
                return;
            }
            if (!file.isFile()) {
                sendText(ex, 404, "Not found: " + path);
                return;
            }
            String name = file.getName();
            String ext = name.contains(".") ? name.substring(name.lastIndexOf('.') + 1).toLowerCase() : "";
            String type = MIME.getOrDefault(ext, "application/octet-stream");
            ex.getResponseHeaders().set("Content-Type", type);
            ex.getResponseHeaders().set("Cache-Control", "no-cache");
            if (ex.getRequestMethod().equals("HEAD")) {
                ex.sendResponseHeaders(200, -1);
                ex.close();
                return;
            }
            ex.sendResponseHeaders(200, file.length());
            try (OutputStream out = ex.getResponseBody()) {
                Files.copy(file.toPath(), out);
            }
        } catch (IllegalArgumentException e) {
            sendText(ex, 400, "Bad request");
        }
    }

    private static void sendText(HttpExchange ex, int status, String text) throws IOException {
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", "text/plain; charset=utf-8");
        ex.sendResponseHeaders(status, bytes.length);
        try (OutputStream out = ex.getResponseBody()) {
            out.write(bytes);
        }
    }
}
