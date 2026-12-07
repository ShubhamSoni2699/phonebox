namespace PhoneBox.Agent;

/// <summary>
/// Cuts a reply into the pieces the laptop voice says one at a time: the phone plays the first piece while the
/// next one is made. A piece ends after ".", "!" or "?" followed by a space (so "2.5" and "file.txt" stay whole) and
/// at each line break. A piece longer than <see cref="MaxPiece"/> characters, such as a log line with no
/// punctuation, is cut after its last comma in the second half of that length, else at its last space, else at the
/// length itself.
/// </summary>
public static class VoiceText
{
    public const int MaxPiece = 240;
    private const string Closers = "\"')]’”»";

    public static IReadOnlyList<string> Sentences(string? text)
    {
        var pieces = new List<string>();
        if (string.IsNullOrWhiteSpace(text)) return pieces;
        var start = 0;
        for (var i = 0; i < text.Length; i++)
        {
            var c = text[i];
            if (c is '\n' or '\r')
            {
                Add(pieces, text[start..i]);
                start = i + 1;
            }
            else if (c is '.' or '!' or '?')
            {
                var end = i + 1;
                while (end < text.Length && Closers.Contains(text[end])) end++;
                if (end < text.Length && !char.IsWhiteSpace(text[end])) continue; // "2.5", "file.txt", "?!"
                Add(pieces, text[start..end]);
                start = end;
                i = end - 1;
            }
        }
        Add(pieces, text[start..]);
        return pieces;
    }

    private static void Add(List<string> pieces, string piece)
    {
        piece = piece.Trim();
        while (piece.Length > MaxPiece)
        {
            // a comma is the better pause, unless it would leave a short piece; then the last space; else a hard cut
            var comma = piece.LastIndexOf(',', MaxPiece - 1);
            var space = piece.LastIndexOf(' ', MaxPiece - 1);
            var cut = comma >= MaxPiece / 2 ? comma + 1 : space >= 1 ? space : comma >= 1 ? comma + 1 : MaxPiece;
            pieces.Add(piece[..cut].Trim());
            piece = piece[cut..].Trim();
        }
        if (piece.Length > 0) pieces.Add(piece);
    }
}
