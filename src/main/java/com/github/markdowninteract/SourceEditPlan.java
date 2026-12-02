package com.github.markdowninteract;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/** UTF-16 half-open ranges, all relative to the same document snapshot. */
final class SourceEditPlan {
    record Replacement(int from, int to, String expected, String replacement) { }
    record Range(int from, int to) { }

    /** Relocate navigation only through a provably unchanged prefix or suffix. */
    static Range relocate(String before, String after, int from, int to) {
        if (from < 0 || to < from || to > before.length()) return null;
        int prefix = 0, suffix = 0;
        while (prefix < before.length() && prefix < after.length() && before.charAt(prefix) == after.charAt(prefix)) prefix++;
        if (to <= prefix) return new Range(from, to);
        while (suffix < before.length() - prefix && suffix < after.length() - prefix
            && before.charAt(before.length() - suffix - 1) == after.charAt(after.length() - suffix - 1)) suffix++;
        if (from >= before.length() - suffix) {
            int delta = after.length() - before.length();
            return new Range(from + delta, to + delta);
        }
        return null;
    }

    static List<Replacement> validate(String source, List<Replacement> replacements) {
        if (replacements.isEmpty()) throw new IllegalArgumentException("The edit plan is empty");
        List<Replacement> sorted = new ArrayList<>(replacements);
        sorted.sort(Comparator.comparingInt(Replacement::from).thenComparingInt(Replacement::to));
        int previousEnd = -1;
        for (Replacement item : sorted) {
            if (item.expected() == null || item.replacement() == null || item.from() < 0
                || item.to() < item.from() || item.to() > source.length() || item.from() < previousEnd
                || item.from() == previousEnd && item.from() == item.to()
                || !source.substring(item.from(), item.to()).equals(item.expected())) {
                throw new IllegalStateException("The source ranges could not be verified. Your draft has been kept.");
            }
            previousEnd = item.to();
        }
        sorted.sort(Comparator.comparingInt(Replacement::from).reversed());
        return List.copyOf(sorted);
    }
}
