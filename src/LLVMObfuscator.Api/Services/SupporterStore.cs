using System.Text.Json;

namespace LLVMObfuscator.Api.Services;

public sealed record SupporterRecord
{
    public string Id { get; init; } = "";
    public string Name { get; init; } = "";
    public decimal Amount { get; init; }
    public string? Utr { get; init; }
    public string? Note { get; init; }
    public string Status { get; init; } = "pending"; // pending | verified | rejected
    public DateTimeOffset CreatedAt { get; init; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? VerifiedAt { get; init; }
}

public sealed record PublicSupporterDto(
    string Id,
    string Name,
    decimal Amount,
    string? Note,
    DateTimeOffset CreatedAt,
    DateTimeOffset? VerifiedAt
);

public sealed record CreateSupporterRequest(
    string? Name,
    decimal Amount,
    string? Utr,
    string? Note
);

/// <summary>
/// Thread-safe JSON file store for Noon Chai UPI supporter submissions.
/// Submissions ALWAYS start as "pending" and require explicit admin verification.
/// </summary>
public sealed class SupporterStore
{
    private readonly string _filePath;
    private readonly object _lock = new();
    private readonly JsonSerializerOptions _jsonOpts = new()
    {
        WriteIndented = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    public SupporterStore(IWebHostEnvironment env)
    {
        var dataDir = Path.Combine(env.ContentRootPath, "App_Data");
        Directory.CreateDirectory(dataDir);
        _filePath = Path.Combine(dataDir, "supporters.json");
    }

    public IReadOnlyList<PublicSupporterDto> GetVerifiedPublic()
    {
        lock (_lock)
        {
            return LoadUnsafe()
                .Where(s => string.Equals(s.Status, "verified", StringComparison.OrdinalIgnoreCase))
                .OrderByDescending(s => s.VerifiedAt ?? s.CreatedAt)
                .Take(100)
                .Select(s => new PublicSupporterDto(s.Id, s.Name, s.Amount, s.Note, s.CreatedAt, s.VerifiedAt))
                .ToList();
        }
    }

    public IReadOnlyList<SupporterRecord> GetAllAdmin()
    {
        lock (_lock)
        {
            return LoadUnsafe()
                .OrderByDescending(s => s.CreatedAt)
                .ToList();
        }
    }

    public SupporterRecord AddPending(string name, decimal amount, string? utr, string? note)
    {
        var record = new SupporterRecord
        {
            Id = Guid.NewGuid().ToString("N")[..12],
            Name = name,
            Amount = amount,
            Utr = string.IsNullOrWhiteSpace(utr) ? null : utr.Trim(),
            Note = string.IsNullOrWhiteSpace(note) ? null : note.Trim(),
            Status = "pending",
            CreatedAt = DateTimeOffset.UtcNow,
            VerifiedAt = null
        };

        lock (_lock)
        {
            var items = LoadUnsafe();
            items.Add(record);
            SaveUnsafe(items);
        }

        return record;
    }

    public SupporterRecord? SetStatus(string id, string newStatus)
    {
        lock (_lock)
        {
            var items = LoadUnsafe();
            var idx = items.FindIndex(s => string.Equals(s.Id, id, StringComparison.Ordinal));
            if (idx < 0) return null;

            var current = items[idx];
            var updated = current with
            {
                Status = newStatus,
                VerifiedAt = newStatus == "verified" ? DateTimeOffset.UtcNow : null
            };
            items[idx] = updated;
            SaveUnsafe(items);
            return updated;
        }
    }

    public bool Delete(string id)
    {
        lock (_lock)
        {
            var items = LoadUnsafe();
            var removed = items.RemoveAll(s => string.Equals(s.Id, id, StringComparison.Ordinal));
            if (removed == 0) return false;
            SaveUnsafe(items);
            return true;
        }
    }

    private List<SupporterRecord> LoadUnsafe()
    {
        if (!File.Exists(_filePath)) return new List<SupporterRecord>();
        try
        {
            var json = File.ReadAllText(_filePath);
            return JsonSerializer.Deserialize<List<SupporterRecord>>(json, _jsonOpts) ?? new List<SupporterRecord>();
        }
        catch
        {
            return new List<SupporterRecord>();
        }
    }

    private void SaveUnsafe(List<SupporterRecord> items)
    {
        var tmp = _filePath + ".tmp";
        var json = JsonSerializer.Serialize(items, _jsonOpts);
        File.WriteAllText(tmp, json);
        File.Move(tmp, _filePath, overwrite: true);
    }
}
