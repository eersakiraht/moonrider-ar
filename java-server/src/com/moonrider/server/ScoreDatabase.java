package com.moonrider.server;

import java.io.File;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Data layer: stores every finished song in an SQLite database using JDBC.
 *
 * Table "plays":
 *   id, song_id, song_name, artist, difficulty, characteristic, mode,
 *   score, accuracy, max_combo, beats_hit, beats_missed, rank, played_at
 */
public class ScoreDatabase {
    private final String url;
    private Connection connection;

    public ScoreDatabase(File file) {
        this.url = "jdbc:sqlite:" + file.getAbsolutePath();
    }

    /** Opens the database and creates the table the first time. */
    public synchronized void init() throws SQLException {
        connection = DriverManager.getConnection(url);
        try (Statement st = connection.createStatement()) {
            st.executeUpdate("CREATE TABLE IF NOT EXISTS plays ("
                    + "id INTEGER PRIMARY KEY AUTOINCREMENT, "
                    + "song_id TEXT NOT NULL, "
                    + "song_name TEXT, "
                    + "artist TEXT, "
                    + "difficulty TEXT, "
                    + "characteristic TEXT, "
                    + "mode TEXT, "
                    + "score INTEGER NOT NULL DEFAULT 0, "
                    + "accuracy REAL NOT NULL DEFAULT 0, "
                    + "max_combo INTEGER NOT NULL DEFAULT 0, "
                    + "beats_hit INTEGER NOT NULL DEFAULT 0, "
                    + "beats_missed INTEGER NOT NULL DEFAULT 0, "
                    + "rank TEXT, "
                    + "played_at INTEGER NOT NULL)");
            st.executeUpdate("CREATE INDEX IF NOT EXISTS idx_plays_song ON plays (song_id, difficulty, mode)");
            st.executeUpdate("CREATE INDEX IF NOT EXISTS idx_plays_time ON plays (played_at)");
        }
    }

    /** Saves one finished song and returns its new id. */
    public synchronized long insertPlay(Play p) throws SQLException {
        String sql = "INSERT INTO plays (song_id, song_name, artist, difficulty, characteristic, mode, "
                + "score, accuracy, max_combo, beats_hit, beats_missed, rank, played_at) "
                + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";
        try (PreparedStatement ps = connection.prepareStatement(sql, Statement.RETURN_GENERATED_KEYS)) {
            ps.setString(1, p.songId);
            ps.setString(2, p.songName);
            ps.setString(3, p.artist);
            ps.setString(4, p.difficulty);
            ps.setString(5, p.characteristic);
            ps.setString(6, p.mode);
            ps.setLong(7, p.score);
            ps.setDouble(8, p.accuracy);
            ps.setInt(9, p.maxCombo);
            ps.setInt(10, p.beatsHit);
            ps.setInt(11, p.beatsMissed);
            ps.setString(12, p.rank);
            ps.setLong(13, p.playedAt);
            ps.executeUpdate();
            try (ResultSet keys = ps.getGeneratedKeys()) {
                return keys.next() ? keys.getLong(1) : -1;
            }
        }
    }

    /** Best score so far for this song + difficulty + mode, or -1 if never played. */
    public synchronized long bestScore(String songId, String difficulty, String mode) throws SQLException {
        String sql = "SELECT MAX(score) FROM plays WHERE song_id = ? AND difficulty = ? AND mode = ?";
        try (PreparedStatement ps = connection.prepareStatement(sql)) {
            ps.setString(1, songId);
            ps.setString(2, difficulty);
            ps.setString(3, mode);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) {
                    long best = rs.getLong(1);
                    return rs.wasNull() ? -1 : best;
                }
                return -1;
            }
        }
    }

    /** Most recent plays first. */
    public synchronized List<Map<String, Object>> history(int limit) throws SQLException {
        String sql = "SELECT id, song_id, song_name, artist, difficulty, mode, score, accuracy, max_combo, "
                + "beats_hit, beats_missed, rank, played_at FROM plays ORDER BY played_at DESC, id DESC LIMIT ?";
        List<Map<String, Object>> rows = new ArrayList<>();
        try (PreparedStatement ps = connection.prepareStatement(sql)) {
            ps.setInt(1, limit);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> r = new LinkedHashMap<>();
                    r.put("id", rs.getLong("id"));
                    r.put("songId", rs.getString("song_id"));
                    r.put("songName", rs.getString("song_name"));
                    r.put("artist", rs.getString("artist"));
                    r.put("difficulty", rs.getString("difficulty"));
                    r.put("mode", rs.getString("mode"));
                    r.put("score", rs.getLong("score"));
                    r.put("accuracy", rs.getDouble("accuracy"));
                    r.put("maxCombo", rs.getInt("max_combo"));
                    r.put("beatsHit", rs.getInt("beats_hit"));
                    r.put("beatsMissed", rs.getInt("beats_missed"));
                    r.put("rank", rs.getString("rank"));
                    r.put("playedAt", rs.getLong("played_at"));
                    rows.add(r);
                }
            }
        }
        return rows;
    }

    /** Best result for each song / difficulty / mode, highest score first. */
    public synchronized List<Map<String, Object>> bestScores(int limit) throws SQLException {
        String sql = "SELECT song_id, MAX(song_name) AS song_name, MAX(artist) AS artist, difficulty, mode, "
                + "MAX(score) AS best, MAX(accuracy) AS best_accuracy, COUNT(*) AS times_played, "
                + "MAX(played_at) AS last_played FROM plays GROUP BY song_id, difficulty, mode "
                + "ORDER BY best DESC LIMIT ?";
        List<Map<String, Object>> rows = new ArrayList<>();
        try (PreparedStatement ps = connection.prepareStatement(sql)) {
            ps.setInt(1, limit);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> r = new LinkedHashMap<>();
                    r.put("songId", rs.getString("song_id"));
                    r.put("songName", rs.getString("song_name"));
                    r.put("artist", rs.getString("artist"));
                    r.put("difficulty", rs.getString("difficulty"));
                    r.put("mode", rs.getString("mode"));
                    r.put("bestScore", rs.getLong("best"));
                    r.put("bestAccuracy", rs.getDouble("best_accuracy"));
                    r.put("timesPlayed", rs.getInt("times_played"));
                    r.put("lastPlayed", rs.getLong("last_played"));
                    rows.add(r);
                }
            }
        }
        return rows;
    }

    /** Total number of finished songs. */
    public synchronized long countPlays() throws SQLException {
        try (Statement st = connection.createStatement(); ResultSet rs = st.executeQuery("SELECT COUNT(*) FROM plays")) {
            return rs.next() ? rs.getLong(1) : 0;
        }
    }

    /** Deletes all saved scores; returns how many were deleted. */
    public synchronized int clearAll() throws SQLException {
        try (Statement st = connection.createStatement()) {
            return st.executeUpdate("DELETE FROM plays");
        }
    }

    public synchronized void close() {
        try {
            if (connection != null) {
                connection.close();
            }
        } catch (SQLException ignored) {
            // closing anyway
        }
    }
}
