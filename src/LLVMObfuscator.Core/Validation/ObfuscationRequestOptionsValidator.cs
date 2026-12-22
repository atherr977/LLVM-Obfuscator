using FluentValidation;
using LLVMObfuscator.Core.Models;

namespace LLVMObfuscator.Core.Validation;

public sealed class ObfuscationRequestOptionsValidator : AbstractValidator<ObfuscationRequestOptions>
{
    private static readonly HashSet<string> AllowedPassIds =
        PassCatalog.All.Select(p => p.Id).ToHashSet(StringComparer.OrdinalIgnoreCase);

    public ObfuscationRequestOptionsValidator()
    {
        RuleFor(x => x.Cycles)
            .InclusiveBetween(1, 5)
            .WithMessage("Cycles must be between 1 and 5 on the web platform.");

        RuleFor(x => x.BogusCodePercentage)
            .InclusiveBetween(0, 100)
            .WithMessage("Bogus code percentage must be between 0 and 100.");

        RuleFor(x => x.FakeLoopCount)
            .InclusiveBetween(0, 15)
            .WithMessage("Fake loop count must be between 0 and 15.");

        RuleFor(x => x.MbaComplexity)
            .InclusiveBetween(1, 5)
            .WithMessage("MBA complexity must be between 1 and 5.");

        RuleFor(x => x.FlatteningProbability)
            .InclusiveBetween(0, 100)
            .WithMessage("Flattening probability must be between 0 and 100.");

        RuleFor(x => x.OutputFormat)
            .Must(f => f is "ll" or "bc")
            .WithMessage("Output format must be 'll' or 'bc'.");

        RuleForEach(x => x.EnabledPasses)
            .Must(id => AllowedPassIds.Contains(id))
            .WithMessage("Unknown obfuscation pass identifier: '{PropertyValue}'.");

        RuleFor(x => x.EnabledPasses)
            .NotEmpty()
            .WithMessage("Select at least one obfuscation pass.");

        RuleForEach(x => x.TargetFunctions)
            .Matches(@"^[A-Za-z0-9_.$@?-]+$")
            .WithMessage("Invalid function identifier: '{PropertyValue}'.");
    }
}
