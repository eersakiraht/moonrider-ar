package com.moonrider.server;

import java.util.Map;

/**
 * One finished song (model class). Built from the JSON the game sends, with validation.
 */
public class Play {
    public String songId;
    public String songName;
    public String artist;
    public String difficulty;
    public String characteristic;
    public String mode;
    public long score;
    public double accuracy;
    public int maxCombo;
    public int beatsHit;
    public int beatsMissed;
    public String rank;
    public long playedAt;

    /** Creates a Play from parsed JSON, checking and limiting every value. */
    public static Play fromJson(Map<String, Object> json) {
        Play p = new Play();
        p.songId = text(json.get("songId"), 200);
        if (p.songId.isEmpty()) {
            throw new IllegalArgumentException("songId is required");
        }
        p.songName = text(json.get("songName"), 200);
        p.artist = text(json.get("artist"), 200);
        p.difficulty = text(json.get("difficulty"), 40);
        p.characteristic = text(json.get("characteristic"), 60);
        p.mode = text(json.get("mode"), 40);
        p.score = Math.max(0, (long) number(json.get("score")));
        p.accuracy = Math.max(0, Math.min(100, number(json.get("accuracy"))));
        p.maxCombo = (int) Math.max(0, number(json.get("maxCombo")));
        p.beatsHit = (int) Math.max(0, number(json.get("beatsHit")));
        p.beatsMissed = (int) Math.max(0, number(json.get("beatsMissed")));
        p.rank = text(json.get("rank"), 4);
        p.playedAt = System.currentTimeMillis();
        return p;
    }

    private static String text(Object value, int maxLength) {
        String s = value == null ? "" : String.valueOf(value);
        return s.length() > maxLength ? s.substring(0, maxLength) : s;
    }

    private static double number(Object value) {
        if (value instanceof Number) {
            double d = ((Number) value).doubleValue();
            return Double.isNaN(d) || Double.isInfinite(d) ? 0 : d;
        }
        if (value instanceof String) {
            try {
                return Double.parseDouble((String) value);
            } catch (NumberFormatException e) {
                return 0;
            }
        }
        return 0;
    }
}
