using System;
using System.Collections.ObjectModel;
using System.IO;
using System.Threading.Tasks;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using LLVMObfuscatorAvalonia.Services;

namespace LLVMObfuscatorAvalonia.ViewModels;

public partial class ResultsViewModel : ObservableObject
{
    private readonly IDialogService? _dialogService;
    private ObfuscationResult? _lastResult;

    [ObservableProperty]
    private int _progressValue;

    [ObservableProperty]
    private string _progressText = "Ready to start obfuscation";

    [ObservableProperty]
    private string _progressDetails = "Select a file and configure obfuscation settings to begin";

    [ObservableProperty]
    private bool _isObfuscationComplete;

    public ObservableCollection<ResultItem> Results { get; } = new();

    public Action? ReturnToFileSelectionAction { get; set; }

    public ResultsViewModel()
        : this(null)
    {
    }

    public ResultsViewModel(IDialogService? dialogService)
    {
        _dialogService = dialogService;
    }

    [RelayCommand]
    private async Task DownloadOutput()
    {
        await SaveArtifactAsync(_lastResult?.OutputFile, "Save Obfuscated File", new[] { "ll", "bc" });
    }

    [RelayCommand]
    private async Task DownloadReport()
    {
        await SaveArtifactAsync(_lastResult?.ReportFile, "Save Obfuscation Report", new[] { "txt", "json" });
    }

    [RelayCommand]
    private void ReturnToFileSelection()
    {
        ReturnToFileSelectionAction?.Invoke();
    }

    private async Task SaveArtifactAsync(string? sourcePath, string dialogTitle, string[] extensions)
    {
        if (string.IsNullOrWhiteSpace(sourcePath) || !File.Exists(sourcePath))
        {
            ProgressDetails = $"File not found: {sourcePath ?? "(none)"}";
            if (_dialogService != null)
            {
                await _dialogService.ShowWarningAsync("File Unavailable", ProgressDetails);
            }
            return;
        }

        if (_dialogService == null)
        {
            ProgressDetails = $"Output available at: {sourcePath}";
            return;
        }

        var destination = await _dialogService.ShowSaveFileDialogAsync(
            dialogTitle,
            Path.GetFileName(sourcePath),
            extensions);

        if (string.IsNullOrWhiteSpace(destination)) return;

        try
        {
            await Task.Run(() => File.Copy(sourcePath, destination, overwrite: true));
            ProgressDetails = $"Saved to: {destination}";
            await _dialogService.ShowInformationAsync("Saved", $"File saved successfully to:\n{destination}");
        }
        catch (Exception ex)
        {
            ProgressDetails = $"Save failed: {ex.Message}";
            await _dialogService.ShowErrorAsync("Save Failed", ex.Message);
        }
    }

    public void UpdateProgress(int value, string text, string details)
    {
        ProgressValue = Math.Clamp(value, 0, 100);
        ProgressText = text;
        ProgressDetails = details;
    }

    public void ResetForNewRun()
    {
        _lastResult = null;
        IsObfuscationComplete = false;
        Results.Clear();
        UpdateProgress(0, "Starting obfuscation...", "Preparing to obfuscate your LLVM IR module");
    }

    public void ShowResult(ObfuscationResult result)
    {
        _lastResult = result;
        Results.Clear();

        if (!result.Success)
        {
            IsObfuscationComplete = false;
            UpdateProgress(0, "Obfuscation failed", result.ErrorMessage ?? "Unknown error");
            Results.Add(new ResultItem("Status", $"Failed (Exit {result.ExitCode})", result.ErrorMessage ?? "Check logs for details"));
            return;
        }

        IsObfuscationComplete = true;
        UpdateProgress(100, "Obfuscation completed!", $"Output: {Path.GetFileName(result.OutputFile)}");

        if (result.MetricsReport is { } m)
        {
            Results.Add(new ResultItem("IR Verification", m.VerificationPassed ? "PASSED" : "FAILED",
                m.VerificationPassed ? "llvm::verifyModule succeeded" : m.VerificationError));
            Results.Add(new ResultItem("Basic Blocks", $"{m.Before.BasicBlocks} -> {m.After.BasicBlocks}",
                FormatDelta(m.Before.BasicBlocks, m.After.BasicBlocks)));
            Results.Add(new ResultItem("Instructions", $"{m.Before.Instructions} -> {m.After.Instructions}",
                FormatDelta(m.Before.Instructions, m.After.Instructions)));
            Results.Add(new ResultItem("Cyclomatic Complexity", $"{m.Before.CyclomaticComplexity} -> {m.After.CyclomaticComplexity}",
                FormatDelta(m.Before.CyclomaticComplexity, m.After.CyclomaticComplexity)));
            Results.Add(new ResultItem("Strings Encrypted", m.Transformations.StringEncryptions.ToString(),
                "Per-string XOR key (no double-null bug)"));
            Results.Add(new ResultItem("Processing Time", $"{m.ElapsedMs:0.0} ms",
                $"Seed used: {m.Seed}"));
            Results.Add(new ResultItem("CFG / Flattening / Loops",
                $"{m.Transformations.ControlFlowObfuscations} / {m.Transformations.FlattenedFunctions} / {m.Transformations.FakeLoops}",
                "Opaque predicates / Flattened funcs / Fake loops"));
            Results.Add(new ResultItem("InstSub / MBA / Const",
                $"{m.Transformations.InstructionSubstitutions} / {m.Transformations.MbaTransformations} / {m.Transformations.ObfuscatedConstants}",
                "Substitutions / MBA / Encrypted constants"));

            if (m.SkippedPasses.Count > 0)
            {
                Results.Add(new ResultItem("Skipped / Quarantined", m.SkippedPasses.Count.ToString(),
                    string.Join(" | ", m.SkippedPasses)));
            }
        }
        else if (result.Statistics.Count > 0)
        {
            foreach (var kv in result.Statistics)
            {
                Results.Add(new ResultItem(kv.Key, kv.Value, "Parsed from text report"));
            }
        }
        else
        {
            Results.Add(new ResultItem("Status", "Completed", "No metrics file was generated by the engine."));
        }
    }

    private static string FormatDelta(int before, int after)
    {
        if (before <= 0) return after > 0 ? $"+{after}" : "0.0%";
        double pct = (after - before) * 100.0 / before;
        return $"{pct:+0.0;-0.0;0.0}% change";
    }
}

public class ResultItem
{
    public string Metric { get; }
    public string Value { get; }
    public string Description { get; }

    public ResultItem(string metric, string value, string description)
    {
        Metric = metric;
        Value = value;
        Description = description;
    }
}
