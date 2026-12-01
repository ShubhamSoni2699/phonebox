namespace PhoneBox.Agent.Tests.Projects;

/// <summary>Made-up answers in each project service's real shape (Projects/Fixtures, written by make-fixtures.py).</summary>
public static class Fixtures
{
    public static string Read(string source, string name) =>
        File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Projects", "Fixtures", source, name + ".json"));
}
