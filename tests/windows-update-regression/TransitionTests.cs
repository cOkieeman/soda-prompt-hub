using SodaPromptHub.Updates;

internal static class TransitionTests
{
    // Use only a disposable copy after applying the legacy signed patch.
    internal static void Finish(string directory, string product, bool faultTests)
    {
        var root = Path.GetFullPath(directory);
        var marker = Path.Combine(root, "desktop-ui", "transition-1.4.1.sodameta");
        var mode = Path.Combine(root, "INSTALL_MODE.json");
        var revision = Path.Combine(root, "updates", "revision.txt");
        var manifest = Path.Combine(root, "PACKAGE_MANIFEST.sha256");
        var original = File.ReadAllBytes(manifest);
        if (!File.Exists(marker) || !File.ReadAllText(mode).Contains("1.4.0"))
            throw new InvalidDataException("Expected a transition test copy");
        if (faultTests)
        {
            void Reject()
            {
                try { VersionTransition.Finish(root, product); }
                catch (InvalidDataException)
                {
                    if (!File.ReadAllBytes(manifest).SequenceEqual(original) || !File.Exists(marker))
                        throw new Exception("Files changed after a failed check");
                    return;
                }
                throw new Exception("Invalid metadata accepted");
            }
            var signed = File.ReadAllBytes(marker);
            var changed = signed.ToArray();
            changed[^1] ^= 1;
            File.WriteAllBytes(marker, changed);
            Reject();
            File.WriteAllBytes(marker, signed);
            var saved = File.ReadAllBytes(mode);
            File.AppendAllText(mode, " ");
            Reject();
            File.WriteAllBytes(mode, saved);
            // Simulate interruption after the first metadata file was committed.
            File.WriteAllText(revision, "1\n");
        }
        VersionTransition.Finish(root, product);
        VersionTransition.Finish(root, product);
        if (File.Exists(marker) || !File.ReadAllText(mode).Contains("1.4.1") ||
            File.ReadAllText(revision).Trim() != "1")
            throw new InvalidOperationException("Incomplete version transition");
        Console.WriteLine($"PASS transition {product}, simulated faults: {faultTests}");
    }
}
