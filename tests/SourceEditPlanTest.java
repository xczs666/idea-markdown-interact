package com.github.crossnotepreview;

import java.util.List;

public class SourceEditPlanTest {
    private static SourceEditPlan.Replacement replacement(int from, int to, String expected, String replacement) {
        return new SourceEditPlan.Replacement(from, to, expected, replacement);
    }
    private static void rejects(String source, List<SourceEditPlan.Replacement> changes) {
        try { SourceEditPlan.validate(source, changes); }
        catch (IllegalArgumentException | IllegalStateException expected) { return; }
        throw new AssertionError("Invalid edit plan was accepted");
    }
    public static void main(String[] args) {
        String source = "😀 A --> B\r\nB --> A";
        var plan = SourceEditPlan.validate(source, List.of(replacement(3, 4, "A", "Request"), replacement(18, 19, "A", "Request")));
        StringBuilder changed = new StringBuilder(source);
        for (var item : plan) changed.replace(item.from(), item.to(), item.replacement());
        if (!changed.toString().equals("😀 Request --> B\r\nB --> Request")) throw new AssertionError("UTF-16 replacement failed");
        rejects(source, List.of(replacement(3, 4, "A", "Request"), replacement(18, 19, "B", "Request")));
        rejects(source, List.of(replacement(3, 6, "A -", "X"), replacement(4, 7, " --", "Y")));
        rejects(source, List.of(replacement(-1, 0, "", "X")));
        rejects(source, List.of(replacement(0, source.length() + 1, source, "X")));
        rejects(source, List.of(replacement(3, 3, "", "X"), replacement(3, 3, "", "Y")));
        rejects(source, List.of());
        var adjacent = SourceEditPlan.validate("AB", List.of(replacement(0, 1, "A", "X"), replacement(1, 2, "B", "Y")));
        if (adjacent.get(0).from() != 1) throw new AssertionError("Changes must be applied in descending order");
        if (!new SourceEditPlan.Range(3, 4).equals(SourceEditPlan.relocate(source, source + "\nMore", 3, 4))) throw new AssertionError("Append must preserve navigation");
        if (!new SourceEditPlan.Range(6, 7).equals(SourceEditPlan.relocate(source, "Hi " + source, 3, 4))) throw new AssertionError("Prefix insertion must shift navigation");
        if (SourceEditPlan.relocate(source, source.replace("A -->", "New -->"), 3, 4) != null) throw new AssertionError("Changed field must not retain a guessed range");
        if (SourceEditPlan.relocate(source, source, -1, 2) != null) throw new AssertionError("Invalid navigation range");
        System.out.println("Source edit plan checks passed");
    }
}
