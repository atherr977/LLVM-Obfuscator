using System;
using System.Collections.ObjectModel;
using System.Linq;
using System.Threading.Tasks;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using LLVMObfuscatorAvalonia.Services;
using Microsoft.Extensions.DependencyInjection;

namespace LLVMObfuscatorAvalonia.ViewModels;

public partial class ConfigurationViewModel : ObservableObject
{
    private readonly ObfuscationService _obfuscationService;
    private string _activePreset = "Standard";

    [ObservableProperty]
    private string _selectedFilePath = "";

    [ObservableProperty]
    private bool _isObfuscationRunning;

    [ObservableProperty]
    private string _outputFileName = "obfuscated_output.ll";

    [ObservableProperty]
    private string _reportFileName = "obfuscation_report.txt";

    [ObservableProperty]
    private int _obfuscationCycles = 1;

    [ObservableProperty]
    private int _bogusCodePercentage = 25;

    [ObservableProperty]
    private int _fakeLoopCount = 2;

    [ObservableProperty]
    private int _mbaComplexity = 2;

    [ObservableProperty]
    private string _seedText = "0";

    [ObservableProperty]
    private string _targetFunctionsCsv = "";

    [ObservableProperty]
    private bool _verifyIR = true;

    public ObservableCollection<ObfuscationOption> ObfuscationOptions { get; } = new();
    public ObservableCollection<PresetOption> PresetOptions { get; } = new();

    public event EventHandler? ObfuscationStarted;
    public event EventHandler<bool>? ObfuscationCompleted;
    public event EventHandler<ObfuscationResult>? ObfuscationFinished;
    public event EventHandler<(int progress, string text, string details)>? ProgressUpdated;
    public event EventHandler<string>? ErrorOccurred;

    public ConfigurationViewModel()
        : this(Program.ServiceProvider?.GetService<ObfuscationService>() ?? new ObfuscationService())
    {
    }

    public ConfigurationViewModel(ObfuscationService obfuscationService)
    {
        _obfuscationService = obfuscationService ?? throw new ArgumentNullException(nameof(obfuscationService));
        _obfuscationService.ProgressUpdated += (_, progressData) => ProgressUpdated?.Invoke(this, progressData);
        _obfuscationService.ObfuscationCompleted += (_, success) => ObfuscationCompleted?.Invoke(this, success);
        _obfuscationService.ErrorOccurred += (_, error) => ErrorOccurred?.Invoke(this, error);

        InitializeObfuscationOptions();
        InitializePresetOptions();
    }

    [RelayCommand]
    private async Task StartObfuscation()
    {
        if (string.IsNullOrWhiteSpace(SelectedFilePath))
        {
            ErrorOccurred?.Invoke(this, "Please select an input file first");
            return;
        }

        if (_obfuscationService.IsRunning)
        {
            ErrorOccurred?.Invoke(this, "Obfuscation is already running");
            return;
        }

        try
        {
            IsObfuscationRunning = true;
            ObfuscationStarted?.Invoke(this, EventArgs.Empty);
            ProgressUpdated?.Invoke(this, (5, "Validating configuration...", $"Preset: {_activePreset}"));

            var options = CreateObfuscationOptions();
            var result = await _obfuscationService.RunObfuscationAsync(options);

            ObfuscationFinished?.Invoke(this, result);

            if (!result.Success && !string.IsNullOrWhiteSpace(result.ErrorMessage))
            {
                ErrorOccurred?.Invoke(this, result.ErrorMessage);
            }
        }
        catch (Exception ex)
        {
            var err = $"Error starting obfuscation: {ex.Message}";
            ErrorOccurred?.Invoke(this, err);
            ObfuscationFinished?.Invoke(this, new ObfuscationResult { Success = false, ErrorMessage = err });
        }
        finally
        {
            IsObfuscationRunning = false;
        }
    }

    [RelayCommand]
    private void CancelObfuscation()
    {
        if (_obfuscationService.IsRunning)
        {
            _obfuscationService.CancelObfuscation();
            ProgressUpdated?.Invoke(this, (0, "Obfuscation cancelled", "Process terminated by user"));
        }
        IsObfuscationRunning = false;
    }

    [RelayCommand]
    private void ApplyPreset(PresetOption? preset)
    {
        if (preset == null) return;

        _activePreset = preset.Name;

        if (preset.Name != "Custom")
        {
            foreach (var option in ObfuscationOptions)
            {
                option.IsEnabled = preset.Options.Contains(option.Name);
            }

            switch (preset.Name)
            {
                case "Basic":
                    ObfuscationCycles = 1;
                    BogusCodePercentage = 15;
                    FakeLoopCount = 1;
                    MbaComplexity = 1;
                    break;
                case "Standard":
                    ObfuscationCycles = 1;
                    BogusCodePercentage = 25;
                    FakeLoopCount = 2;
                    MbaComplexity = 2;
                    break;
                case "Aggressive":
                    ObfuscationCycles = 2;
                    BogusCodePercentage = 40;
                    FakeLoopCount = 4;
                    MbaComplexity = 3;
                    break;
            }
        }

        ProgressUpdated?.Invoke(this, (5, $"Applied preset: {preset.Name}", "Review options and start obfuscation"));
    }

    public ObfuscationOptions CreateObfuscationOptions()
    {
        uint parsedSeed = 0;
        if (!string.IsNullOrWhiteSpace(SeedText) && uint.TryParse(SeedText.Trim(), out var s))
        {
            parsedSeed = s;
        }

        // IMPORTANT: Honor exact user selections—never overwrite checkboxes with ApplyPreset()!
        return new ObfuscationOptions
        {
            InputFile = SelectedFilePath,
            OutputFile = OutputFileName,
            ReportFile = ReportFileName,
            PresetMode = _activePreset,
            ControlFlow = GetOptionValue("Control Flow Obfuscation"),
            StringEncryption = GetOptionValue("String Encryption"),
            BogusCode = GetOptionValue("Bogus Code Insertion"),
            FakeLoops = GetOptionValue("Fake Loop Insertion"),
            InstructionSubstitution = GetOptionValue("Instruction Substitution"),
            ControlFlowFlattening = GetOptionValue("Control Flow Flattening"),
            MixedBooleanArithmetic = GetOptionValue("Mixed Boolean Arithmetic"),
            IndirectCalls = GetOptionValue("Indirect Function Calls"),
            ConstantObfuscation = GetOptionValue("Constant Obfuscation"),
            AntiDebug = GetOptionValue("Anti-Debugging (Windows)"),
            AntiTamper = false,
            Virtualization = false,
            Polymorphic = false,
            AntiAnalysis = false,
            Metamorphic = false,
            DynamicObfuscation = false,
            DecryptAtStartup = true,
            VerifyIR = VerifyIR,
            Seed = parsedSeed,
            ObfuscationCycles = Math.Clamp(ObfuscationCycles, 1, 10),
            BogusCodePercentage = Math.Clamp(BogusCodePercentage, 0, 100),
            FakeLoopCount = Math.Clamp(FakeLoopCount, 0, 20),
            MBAComplexity = Math.Clamp(MbaComplexity, 1, 5),
            TargetFunctionsCsv = TargetFunctionsCsv.Trim(),
            Verbose = true
        };
    }

    private bool GetOptionValue(string optionName)
        => ObfuscationOptions.FirstOrDefault(o => o.Name == optionName)?.IsEnabled ?? false;

    private void InitializeObfuscationOptions()
    {
        ObfuscationOptions.Clear();
        ObfuscationOptions.Add(new ObfuscationOption("Control Flow Obfuscation", true));
        ObfuscationOptions.Add(new ObfuscationOption("String Encryption", true));
        ObfuscationOptions.Add(new ObfuscationOption("Bogus Code Insertion", true));
        ObfuscationOptions.Add(new ObfuscationOption("Fake Loop Insertion", true));
        ObfuscationOptions.Add(new ObfuscationOption("Instruction Substitution", true));
        ObfuscationOptions.Add(new ObfuscationOption("Control Flow Flattening", false));
        ObfuscationOptions.Add(new ObfuscationOption("Mixed Boolean Arithmetic", false));
        ObfuscationOptions.Add(new ObfuscationOption("Indirect Function Calls", false));
        ObfuscationOptions.Add(new ObfuscationOption("Constant Obfuscation", false));
        ObfuscationOptions.Add(new ObfuscationOption("Anti-Debugging (Windows)", false));
    }

    private void InitializePresetOptions()
    {
        PresetOptions.Clear();
        PresetOptions.Add(new PresetOption("Basic", "Light protection\nMinimal overhead",
            new[] { "Control Flow Obfuscation", "String Encryption" }));
        PresetOptions.Add(new PresetOption("Standard", "Balanced security\nRecommended",
            new[] { "Control Flow Obfuscation", "String Encryption", "Bogus Code Insertion", "Fake Loop Insertion", "Instruction Substitution" }));
        PresetOptions.Add(new PresetOption("Aggressive", "Maximum verified passes\nHigher overhead",
            new[]
            {
                "Control Flow Obfuscation", "String Encryption", "Bogus Code Insertion",
                "Fake Loop Insertion", "Instruction Substitution", "Control Flow Flattening",
                "Mixed Boolean Arithmetic", "Indirect Function Calls", "Constant Obfuscation"
            }));
        PresetOptions.Add(new PresetOption("Custom", "Manual selection\nFull control",
            Array.Empty<string>()));
    }
}
