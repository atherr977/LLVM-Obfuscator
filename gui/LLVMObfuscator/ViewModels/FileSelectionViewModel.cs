using System;
using System.IO;
using System.Threading.Tasks;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Controls.ApplicationLifetimes;
using Avalonia.Platform.Storage;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using LLVMObfuscatorAvalonia.Services;
using Microsoft.Extensions.DependencyInjection;

namespace LLVMObfuscatorAvalonia.ViewModels;

public partial class FileSelectionViewModel : ObservableObject
{
    private readonly IDialogService? _dialogService;
    private readonly long _maxFileSizeBytes;

    [ObservableProperty]
    private string _selectedFilePath = "";

    [ObservableProperty]
    private string _fileStatusText = "No file selected";

    [ObservableProperty]
    private string _fileInfoText = "Supported: .ll (LLVM IR), .bc (LLVM Bitcode) files • Max size: 50MB";

    [ObservableProperty]
    private bool _isFileSelected;

    [ObservableProperty]
    private string _outputFileName = "obfuscated_output.ll";

    [ObservableProperty]
    private string _reportFileName = "obfuscation_report.txt";

    public event EventHandler<string>? FileSelected;

    public FileSelectionViewModel()
        : this(Program.ServiceProvider?.GetService<IDialogService>(), 50L * 1024 * 1024)
    {
    }

    public FileSelectionViewModel(IDialogService? dialogService, long maxFileSizeBytes = 50L * 1024 * 1024)
    {
        _dialogService = dialogService;
        _maxFileSizeBytes = maxFileSizeBytes > 0 ? maxFileSizeBytes : 50L * 1024 * 1024;
        FileInfoText = $"Supported: .ll (LLVM IR), .bc (LLVM Bitcode) files • Max size: {FormatFileSize(_maxFileSizeBytes)}";
    }

    [RelayCommand]
    private async Task BrowseFiles()
    {
        try
        {
            string? filePath = null;

            if (_dialogService != null)
            {
                filePath = await _dialogService.ShowOpenFileDialogAsync(
                    "Select LLVM IR File",
                    new[] { "ll", "bc" });
            }
            else
            {
                var topLevel = GetTopLevel();
                if (topLevel?.StorageProvider is not { } storageProvider)
                {
                    FileStatusText = "File dialog not available";
                    return;
                }

                var fileTypes = new[]
                {
                    new FilePickerFileType("LLVM IR Files")
                    {
                        Patterns = new[] { "*.ll", "*.bc" },
                        MimeTypes = new[] { "text/plain", "application/octet-stream" }
                    },
                    new FilePickerFileType("All Files")
                    {
                        Patterns = new[] { "*.*" }
                    }
                };

                var files = await storageProvider.OpenFilePickerAsync(new FilePickerOpenOptions
                {
                    Title = "Select LLVM IR File",
                    AllowMultiple = false,
                    FileTypeFilter = fileTypes
                });
                filePath = files.Count > 0 ? files[0].Path.LocalPath : null;
            }

            if (!string.IsNullOrEmpty(filePath))
            {
                await LoadFile(filePath);
            }
        }
        catch (Exception ex)
        {
            FileStatusText = $"Error: {ex.Message}";
        }
    }

    private static TopLevel? GetTopLevel()
    {
        if (Application.Current?.ApplicationLifetime is IClassicDesktopStyleApplicationLifetime desktop)
        {
            return desktop.MainWindow;
        }
        return null;
    }

    public Task LoadFile(string filePath)
    {
        if (!File.Exists(filePath))
        {
            FileStatusText = "File not found";
            IsFileSelected = false;
            return Task.CompletedTask;
        }

        var extension = Path.GetExtension(filePath).ToLowerInvariant();
        if (extension != ".ll" && extension != ".bc")
        {
            FileStatusText = "Invalid file type";
            FileInfoText = "Only .ll (LLVM IR) and .bc (LLVM Bitcode) files are supported";
            IsFileSelected = false;
            return Task.CompletedTask;
        }

        var fileInfo = new FileInfo(filePath);
        if (fileInfo.Length > _maxFileSizeBytes)
        {
            FileStatusText = "File too large";
            FileInfoText = $"File size ({FormatFileSize(fileInfo.Length)}) exceeds limit ({FormatFileSize(_maxFileSizeBytes)})";
            IsFileSelected = false;
            return Task.CompletedTask;
        }

        SelectedFilePath = filePath;
        FileStatusText = $"Selected: {fileInfo.Name}";
        FileInfoText = $"Size: {FormatFileSize(fileInfo.Length)} • Modified: {fileInfo.LastWriteTime:yyyy-MM-dd}";
        IsFileSelected = true;

        var inputName = Path.GetFileNameWithoutExtension(filePath);
        var inputExt = Path.GetExtension(filePath);
        OutputFileName = $"{inputName}_obfuscated{inputExt}";
        ReportFileName = $"{inputName}_report.txt";

        FileSelected?.Invoke(this, filePath);
        return Task.CompletedTask;
    }

    private static string FormatFileSize(long bytes)
    {
        string[] sizes = { "B", "KB", "MB", "GB" };
        double len = bytes;
        int order = 0;
        while (len >= 1024 && order < sizes.Length - 1)
        {
            order++;
            len /= 1024;
        }
        return $"{len:0.##} {sizes[order]}";
    }
}

public partial class ObfuscationOption : ObservableObject
{
    [ObservableProperty]
    private string _name;

    [ObservableProperty]
    private bool _isEnabled;

    public ObfuscationOption(string name, bool isEnabled)
    {
        Name = name;
        IsEnabled = isEnabled;
    }
}

public class PresetOption
{
    public string Name { get; }
    public string Description { get; }
    public string[] Options { get; }

    public PresetOption(string name, string description, string[] options)
    {
        Name = name;
        Description = description;
        Options = options;
    }
}
