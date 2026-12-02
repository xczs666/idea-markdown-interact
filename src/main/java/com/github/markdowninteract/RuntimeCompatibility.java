package com.github.markdowninteract;

import java.io.IOException;

/** Validates the actual Node process, including Rosetta runtimes on Apple Silicon. */
final class RuntimeCompatibility {
    private RuntimeCompatibility() {}

    static void validate(String output, String platform, String architecture, int minimumMajor) throws IOException {
        String[] values = output.split("\\|", -1);
        if (values.length != 3) throw new IOException("Unable to determine Node.js runtime details: " + output);
        int major;
        try {
            major = Integer.parseInt(values[2].split("\\.", 2)[0]);
        } catch (NumberFormatException error) {
            throw new IOException("Unable to determine Node.js version: " + values[2], error);
        }
        if (major < minimumMajor) {
            throw new IOException("Node.js " + minimumMajor + "+ is required, but found " + values[2]);
        }
        boolean matchingArchitecture = architecture.equals(values[1])
            || (architecture.equals("universal") && (values[1].equals("arm64") || values[1].equals("x64")));
        if (!platform.equals(values[0]) || !matchingArchitecture) {
            throw new IOException("This plugin contains " + platform + "-" + architecture
                + " runtime dependencies, but Node.js is " + values[0] + "-" + values[1]
                + ". Markdown Interact currently supports macOS with arm64 or x64 Node.js.");
        }
    }
}
