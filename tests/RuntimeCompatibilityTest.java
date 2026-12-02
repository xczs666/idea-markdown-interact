package com.github.markdowninteract;

import java.io.IOException;

public final class RuntimeCompatibilityTest {
    public static void main(String[] args) throws Exception {
        for (String arch : new String[] { "arm64", "x64" }) {
            RuntimeCompatibility.validate("darwin|" + arch + "|18.0.0", "darwin", "universal", 18);
            RuntimeCompatibility.validate("darwin|" + arch + "|26.13.1", "darwin", "universal", 18);
            RuntimeCompatibility.validate("darwin|" + arch + "|18.20.8", "darwin", arch, 18);
        }
        for (String invalid : new String[] { "linux|x64|26.0.0", "win32|arm64|26.0.0", "darwin|ia32|26.0.0", "darwin|arm64|16.20.0", "invalid", "darwin|arm64|unknown" }) {
            try {
                RuntimeCompatibility.validate(invalid, "darwin", "universal", 18);
                throw new AssertionError("Accepted incompatible Node runtime: " + invalid);
            } catch (IOException expected) { /* Expected rejection. */ }
        }
        try {
            RuntimeCompatibility.validate("darwin|x64|26.0.0", "darwin", "arm64", 18);
            throw new AssertionError("Accepted x64 Node with an arm64-only package");
        } catch (IOException expected) { /* Existing architecture-specific packages stay strict. */ }
        System.out.println("Runtime compatibility checks passed (13 cases)");
    }
}
