using Xunit;

namespace PhoneBox.Agent.Tests;

// The laptop voice says a reply one piece at a time, so the phone hears the first sentence while the rest is made.
public sealed class VoiceTextTests
{
    [Fact]
    public void SplitsOnSentenceEnds()
    {
        Assert.Equal(
            ["The build passed.", "Shall I push it?", "Done!", "Next line", "and \"quoted.\"", "Last"],
            VoiceText.Sentences("The build passed. Shall I push it?  Done!\nNext line\r\nand \"quoted.\" Last"));
    }

    [Fact]
    public void KeepsAbbreviationLikeDecimals()
    {
        Assert.Equal(["Version 2.5 is out."], VoiceText.Sentences("Version 2.5 is out."));
        Assert.Equal(["See file.txt and v1.2.3 now."], VoiceText.Sentences("See file.txt and v1.2.3 now."));
    }

    [Fact]
    public void SplitsALongLineWithoutPunctuationIntoPiecesOfAtMost240()
    {
        var words = string.Join(' ', Enumerable.Range(0, 900).Select(i => "w" + (i % 97)));
        var text = words[..2000];
        var pieces = VoiceText.Sentences(text);
        Assert.True(pieces.Count >= 9, $"{pieces.Count} pieces");
        Assert.All(pieces, p => Assert.InRange(p.Length, 1, 240));
        Assert.Equal(text.Replace(" ", ""), string.Concat(pieces).Replace(" ", ""));

        // a line with no space at all is cut at 240
        var log = new string('x', 2000);
        var cut = VoiceText.Sentences(log);
        Assert.All(cut, p => Assert.InRange(p.Length, 1, 240));
        Assert.Equal(log, string.Concat(cut));

        // a comma is a better place to stop than the middle of a clause
        var commas = string.Join(", ", Enumerable.Range(0, 60).Select(i => "item number " + i));
        Assert.All(VoiceText.Sentences(commas).SkipLast(1), p => Assert.EndsWith(",", p));
    }

    [Fact]
    public void BlankTextGivesNoPieces()
    {
        Assert.Empty(VoiceText.Sentences(""));
        Assert.Empty(VoiceText.Sentences("   \n\r\n  "));
        Assert.Empty(VoiceText.Sentences(null));
        Assert.Equal(["Hi."], VoiceText.Sentences("\n\nHi.\n\n"));
    }
}
