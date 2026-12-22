using Avalonia;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Serilog;
using Serilog.Events;
using System;
using System.IO;

namespace LLVMObfuscatorAvalonia;

/// <summary>
/// Application entry point with dependency injection setup
/// </summary>
public class Program
{
    public static IServiceProvider? ServiceProvider { get; private set; }

    [STAThread]
    public static void Main(string[] args)
    {
        try
        {
            ConfigureLogging();

            var host = Host.CreateDefaultBuilder(args)
                .ConfigureAppConfiguration((_, config) =>
                {
                    config.SetBasePath(AppDomain.CurrentDomain.BaseDirectory);
                    config.AddJsonFile("appsettings.json", optional: true, reloadOnChange: false);
                })
                .ConfigureServices((context, services) => ConfigureServices(context.Configuration, services))
                .UseSerilog()
                .Build();

            ServiceProvider = host.Services;

            BuildAvaloniaApp()
                .StartWithClassicDesktopLifetime(args);
        }
        catch (Exception ex)
        {
            Log.Fatal(ex, "Application terminated unexpectedly");
        }
        finally
        {
            Log.CloseAndFlush();
        }
    }

    public static AppBuilder BuildAvaloniaApp()
        => AppBuilder.Configure<App>()
            .UsePlatformDetect()
            .WithInterFont()
            .LogToTrace();

    private static void ConfigureServices(IConfiguration configuration, IServiceCollection services)
    {
        services.AddSingleton<IConfiguration>(configuration);

        // Configuration & UI services
        services.AddSingleton<Services.IConfigurationService, Services.ConfigurationService>();
        services.AddSingleton<Services.IDialogService, Services.DialogService>();
        services.AddSingleton<Services.INotificationService, Services.NotificationService>();

        // Validators
        services.AddTransient<Validators.ObfuscationOptionsValidator>();

        // Obfuscation engine bridge (reads timeout from appsettings.json)
        services.AddTransient<Services.ObfuscationService>(provider =>
        {
            var timeoutSeconds = configuration.GetValue<int>("Obfuscation:Timeout", 300);
            var validator = provider.GetRequiredService<Validators.ObfuscationOptionsValidator>();
            return new Services.ObfuscationService(validator, TimeSpan.FromSeconds(Math.Max(10, timeoutSeconds)));
        });

        // ViewModels
        services.AddTransient<ViewModels.FileSelectionViewModel>(provider =>
            new ViewModels.FileSelectionViewModel(
                provider.GetRequiredService<Services.IDialogService>(),
                configuration.GetValue<long>("Obfuscation:MaxFileSize", 50L * 1024 * 1024)));
        services.AddTransient<ViewModels.ConfigurationViewModel>(provider =>
            new ViewModels.ConfigurationViewModel(provider.GetRequiredService<Services.ObfuscationService>()));
        services.AddTransient<ViewModels.ResultsViewModel>(provider =>
            new ViewModels.ResultsViewModel(provider.GetRequiredService<Services.IDialogService>()));
        services.AddTransient<ViewModels.MainWindowViewModel>();
    }

    private static void ConfigureLogging()
    {
        var logsDirectory = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            "LLVMObfuscator",
            "Logs"
        );

        if (!Directory.Exists(logsDirectory))
        {
            Directory.CreateDirectory(logsDirectory);
        }

        Log.Logger = new LoggerConfiguration()
            .MinimumLevel.Debug()
            .MinimumLevel.Override("Microsoft", LogEventLevel.Information)
            .Enrich.FromLogContext()
            .Enrich.WithProperty("Application", "LLVMObfuscator")
            .WriteTo.Debug()
            .WriteTo.Console()
            .WriteTo.File(
                Path.Combine(logsDirectory, "llvm-obfuscator-.log"),
                rollingInterval: RollingInterval.Day,
                retainedFileCountLimit: 30,
                fileSizeLimitBytes: 10485760,
                outputTemplate: "{Timestamp:yyyy-MM-dd HH:mm:ss.fff zzz} [{Level:u3}] {Message:lj}{NewLine}{Exception}"
            )
            .CreateLogger();

        Log.Information("LLVM Obfuscator Application Starting");
        Log.Information("Logs Directory: {LogsDirectory}", logsDirectory);
    }
}
