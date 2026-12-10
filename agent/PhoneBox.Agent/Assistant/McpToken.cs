using System.Security.Cryptography;

namespace PhoneBox.Agent;

public sealed class McpToken
{
    public string Value { get; } = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32));
}
