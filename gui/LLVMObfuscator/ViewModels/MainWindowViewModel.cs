using System;
using System.Collections.ObjectModel;
using System.Linq;
using System.Threading.Tasks;
using Avalonia;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using LLVMObfuscatorAvalonia.Services;
using LLVMObfuscatorAvalonia.Views;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace LLVMObfuscatorAvalonia.ViewModels;

public partial class MainWindowViewModel : ObservableObject
{
    private readonly ILogger<MainWindowViewModel>? _logger;
    private readonly IConfigurationService? _configService;
    private readonly IDialogService? _dialogService;
    private readonly INotificationService? _notificationService;

    [ObservableProperty]
    private string _statusMessage = "Ready";

    [ObservableProperty]
    private string _themeButtonText = "Dark";

    [ObservableProperty]
    private bool _isDarkTheme;

    [ObservableProperty]
    private string _applicationTitle = "LLVM Code Obfuscator";

    [ObservableProperty]
    private object _currentView = null!;

    [ObservableProperty]
    private bool _isFileSelectionVisible = true;

    [ObservableProperty]
    private bool _isConfigurationVisible;

    [ObservableProperty]
    private bool _isResultsVisible;

    public FileSelectionViewModel FileSelectionViewModel { get; }
    public ConfigurationViewModel ConfigurationViewModel { get; }
    public ResultsViewModel ResultsViewModel { get; }

    private FileSelectionView? _fileSelectionView;
    private ConfigurationView? _configurationView;
    private ResultsView? _resultsView;

    public ObservableCollection<string> RecentFiles { get; } = new();
    public ObservableCollection<string> Notifications { get; } = new();

    public Avalonia.Controls.Window? Window { get; set; }

    public MainWindowViewModel()
        : this(
            Program.ServiceProvider?.GetService<ILogger<MainWindowViewModel>>(),
            Program.ServiceProvider?.GetService<IConfigurationService>(),
            Program.ServiceProvider?.GetService<IDialogService>(),
            Program.ServiceProvider?.GetService<INotificationService>(),
            Program.ServiceProvider?.GetService<FileSelectionViewModel>(),
            Program.ServiceProvider?.GetService<ConfigurationViewModel>(),
            Program.ServiceProvider?.GetService<ResultsViewModel>())
    {
    }

    public MainWindowViewModel(
        ILogger<MainWindowViewModel>? logger,
        IConfigurationService? configService,
        IDialogService? dialogService,
        INotificationService? notificationService,
        FileSelectionViewModel? fileSelectionViewModel = null,
        ConfigurationViewModel? configurationViewModel = null,
        ResultsViewModel? resultsViewModel = null)
    {
        _logger = logger;
        _configService = configService;
        _dialogService = dialogService;
        _notificationService = notificationService;

        FileSelectionViewModel = fileSelectionViewModel ?? new FileSelectionViewModel();
        ConfigurationViewModel = configurationViewModel ?? new ConfigurationViewModel();
        ResultsViewModel = resultsViewModel ?? new ResultsViewModel(_dialogService);

        FileSelectionViewModel.FileSelected += (_, filePath) => OnFileSelected(filePath);
        ConfigurationViewModel.ObfuscationStarted += (_, _) => OnObfuscationStarted();
        ConfigurationViewModel.ObfuscationFinished += (_, result) => OnObfuscationFinished(result);
        ConfigurationViewModel.ProgressUpdated += (_, progress) => OnProgressUpdated(progress);
        ConfigurationViewModel.ErrorOccurred += (_, error) => OnErrorOccurred(error);
        ResultsViewModel.ReturnToFileSelectionAction = ReturnToFileSelection;

        if (_notificationService != null)
        {
            _notificationService.NotificationShown += OnNotificationShown;
        }

        LoadRecentFiles();
        LoadThemePreference();
        SetCurrentView(FileSelectionViewModel);
    }

    [RelayCommand]
    private void ToggleTheme()
    {
        IsDarkTheme = !IsDarkTheme;
        ThemeButtonText = IsDarkTheme ? "Light" : "Dark";

        if (Application.Current != null)
        {
            Application.Current.RequestedThemeVariant = IsDarkTheme
                ? Avalonia.Styling.ThemeVariant.Dark
                : Avalonia.Styling.ThemeVariant.Light;
        }

        if (_configService != null)
        {
            _configService.Settings.Application.Theme = IsDarkTheme ? "Dark" : "Light";
            _ = _configService.SaveSettingsAsync();
        }

        StatusMessage = IsDarkTheme ? "Switched to dark theme" : "Switched to light theme";
        _logger?.LogInformation("Theme toggled to {Theme}", IsDarkTheme ? "Dark" : "Light");
    }

    [RelayCommand]
    private async Task Help()
    {
        var helpMessage = @"LLVM Code Obfuscator Help

Workflow:
1. File Selection: Browse or drag-and-drop a valid .ll or .bc file (max 50 MB).
2. Configuration: Pick a preset or customize verified passes, RNG seed, cycles, and target functions.
3. Results: Monitor live progress, inspect real Before/After IR metrics, verify IR status, and save output/report files.

Note: Unfinished prototype passes (Virtualization, Anti-Tamper, Polymorphic, Metamorphic, Dynamic) are quarantined in Stage 1 so output IR stays valid.";

        if (_dialogService != null)
        {
            await _dialogService.ShowInformationAsync("Help", helpMessage);
        }
    }

    [RelayCommand]
    private async Task About()
    {
        var aboutMessage = @"LLVM Code Obfuscator
Version 4.1.0 (Stage 1 Stabilized)

Desktop frontend for the modular C++17 LLVM IR obfuscation engine.

Verified Core Passes:
• Control Flow Obfuscation (opaque predicates)
• String Encryption (per-string XOR key)
• Bogus Code & Fake Loop Insertion (PHI-safe)
• Instruction Substitution & MBA
• Control Flow Flattening (with reg2mem)
• Indirect Calls & Safe Constant Obfuscation
• Anti-Debugging (Windows only)

Built with .NET 8, Avalonia UI 11, Serilog, and FluentValidation.";

        if (_dialogService != null)
        {
            await _dialogService.ShowInformationAsync("About", aboutMessage);
        }
    }

    [RelayCommand]
    private void Minimize()
    {
        if (Window != null)
        {
            Window.WindowState = Avalonia.Controls.WindowState.Minimized;
        }
    }

    [RelayCommand]
    private async Task Close()
    {
        var confirmed = _dialogService == null || await _dialogService.ShowConfirmationAsync(
            "Exit Application",
            "Are you sure you want to exit?");

        if (confirmed)
        {
            if (_configService != null)
            {
                await _configService.SaveSettingsAsync();
            }
            Window?.Close();
        }
    }

    private void OnFileSelected(string filePath)
    {
        StatusMessage = $"File selected: {System.IO.Path.GetFileName(filePath)}";
        ConfigurationViewModel.SelectedFilePath = filePath;
        // Propagate user-specified output & report names from FileSelectionView!
        ConfigurationViewModel.OutputFileName = FileSelectionViewModel.OutputFileName;
        ConfigurationViewModel.ReportFileName = FileSelectionViewModel.ReportFileName;

        _configService?.AddRecentFile(filePath);
        LoadRecentFiles();

        SetCurrentView(ConfigurationViewModel);
        _notificationService?.ShowSuccess($"Loaded: {System.IO.Path.GetFileName(filePath)}");
    }

    private void OnObfuscationStarted()
    {
        StatusMessage = "Obfuscation in progress...";
        ResultsViewModel.ResetForNewRun();
        SetCurrentView(ResultsViewModel);
        _notificationService?.ShowInformation("Obfuscation started");
    }

    private void OnObfuscationFinished(ObfuscationResult result)
    {
        ResultsViewModel.ShowResult(result);

        if (result.Success)
        {
            StatusMessage = "Obfuscation completed successfully";
            _notificationService?.ShowSuccess("Obfuscation completed successfully");
        }
        else
        {
            StatusMessage = "Obfuscation failed — see details below";
            _notificationService?.ShowError(result.ErrorMessage ?? "Obfuscation failed");
        }
    }

    private void OnProgressUpdated((int progress, string text, string details) progressData)
    {
        ResultsViewModel.UpdateProgress(progressData.progress, progressData.text, progressData.details);
    }

    private void OnErrorOccurred(string error)
    {
        _logger?.LogError("Obfuscation error: {Error}", error);
        StatusMessage = $"Error: {error}";
    }

    public void ReturnToFileSelection()
    {
        StatusMessage = "Ready";
        SetCurrentView(FileSelectionViewModel);
        _notificationService?.ShowInformation("Returned to file selection");
    }

    private void OnNotificationShown(object? sender, NotificationEventArgs e)
    {
        Notifications.Insert(0, $"[{e.Type}] {e.Message}");
        while (Notifications.Count > 10)
        {
            Notifications.RemoveAt(Notifications.Count - 1);
        }
    }

    private void LoadRecentFiles()
    {
        RecentFiles.Clear();
        var recentFiles = _configService?.GetRecentFiles() ?? new System.Collections.Generic.List<string>();
        foreach (var file in recentFiles.Take(10))
        {
            RecentFiles.Add(file);
        }
    }

    private void LoadThemePreference()
    {
        if (_configService?.Settings?.Application != null)
        {
            IsDarkTheme = _configService.Settings.Application.Theme == "Dark";
            ThemeButtonText = IsDarkTheme ? "Light" : "Dark";
        }
    }

    private void SetCurrentView(object viewModel)
    {
        if (viewModel == FileSelectionViewModel)
        {
            _fileSelectionView ??= new FileSelectionView { DataContext = FileSelectionViewModel };
            CurrentView = _fileSelectionView;
        }
        else if (viewModel == ConfigurationViewModel)
        {
            _configurationView ??= new ConfigurationView { DataContext = ConfigurationViewModel };
            CurrentView = _configurationView;
        }
        else if (viewModel == ResultsViewModel)
        {
            _resultsView ??= new ResultsView { DataContext = ResultsViewModel };
            CurrentView = _resultsView;
        }

        IsFileSelectionVisible = viewModel == FileSelectionViewModel;
        IsConfigurationVisible = viewModel == ConfigurationViewModel;
        IsResultsVisible = viewModel == ResultsViewModel;
    }
}
