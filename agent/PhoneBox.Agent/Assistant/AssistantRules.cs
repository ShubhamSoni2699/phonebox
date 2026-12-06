using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace PhoneBox.Agent;

public sealed record RuleMatch(string Tool, JsonElement Input);

/// <summary>The laptop actions recognized by the grouped Home panel, matched before asking the assistant's brain.</summary>
public static partial class AssistantRules
{
    [GeneratedRegex(@"\s+")]
    private static partial Regex Whitespace();
    [GeneratedRegex(@"^(?:set )?(?:the )?(?:laptop |computer |pc )?volume(?: to)? ([0-9]{1,3})(?: ?%| percent)?$")]
    private static partial Regex Volume();
    [GeneratedRegex(@"^(?:(?:skip to the )?next (?:track|song)|skip(?: track| song)?|next)$")]
    private static partial Regex NextTrack();
    [GeneratedRegex(@"^(?:previous|previous (?:track|song)|go back a (?:track|song))$")]
    private static partial Regex PreviousTrack();
    [GeneratedRegex(@"^(?:play|pause|resume)(?: the)?(?: music| media| song| track)?$")]
    private static partial Regex PlayPause();
    [GeneratedRegex(@"^(?:open|launch|start|run) (?:the )?")]
    private static partial Regex ShortcutPrefix();

    public static RuleMatch? Match(string text, AgentConfig cfg)
    {
        var phrase = Whitespace().Replace(text.Trim().ToLowerInvariant().TrimEnd('.', '!', '?'), " ");
        if (phrase.Length == 0) return null;

        var volume = Volume().Match(phrase);
        if (volume.Success)
        {
            var level = int.Parse(volume.Groups[1].Value, CultureInfo.InvariantCulture);
            if (level <= 100) return new("set_volume", JsonSerializer.SerializeToElement(new { level }));
        }
        if (NextTrack().IsMatch(phrase)) return Media("next");
        if (PreviousTrack().IsMatch(phrase)) return Media("prev");
        if (PlayPause().IsMatch(phrase)) return Media("playpause");

        var name = ShortcutPrefix().Replace(phrase, "");
        return FindShortcut(cfg, name)?.Label.Trim() is { Length: > 0 and <= 100 } label
            ? new("run_shortcut", JsonSerializer.SerializeToElement(new { name = label }))
            : null;
    }

    internal static Shortcut? FindShortcut(AgentConfig cfg, string name) =>
        name.Length == 0 ? null : cfg.Shortcuts.FirstOrDefault(s => string.Equals(s.Label?.Trim(), name, StringComparison.OrdinalIgnoreCase));

    private static RuleMatch Media(string action) => new("media_control", JsonSerializer.SerializeToElement(new { action }));
}
