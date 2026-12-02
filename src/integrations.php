<?php
require_once "includes/session.php";

if ($isAuthenticated === false) {
    header('Location: signin.php?redirectUrl=' . urlencode($_SERVER['REQUEST_URI'] ?? '/'));
    exit();
}

require_once "webhook.secrets.php";
require_once "includes/constants.php";
require_once "includes/log-stream.php";
require_once "includes/api-guards.php";

$user = $_SESSION['user'];
$userId = getCurrentUserId();
$apiHeaders = ["X-Api-Key: $gstracciniApiKey"];

$title = "Integration Details";
$providers = [
    "SonarCloud" => "https://cdn.simpleicons.org/SonarQubeCloud",
    "AppVeyor" => "https://cdn.simpleicons.org/Appveyor",
    "Claude" => "https://cdn.simpleicons.org/Claude",
    "Codacy" => "https://cdn.simpleicons.org/Codacy",
    "Codecov" => "https://cdn.simpleicons.org/Codecov",
    "DeepSource" => "/images/Deepsource.png",
    "CodeClimate" => "https://cdn.simpleicons.org/Codeclimate",
    "Snyk" => "https://cdn.simpleicons.org/Snyk",
    "OpenAI" => "/images/OpenAI.png",
    "Llama" => "/images/Llama.png",
    "CPanel" => "https://cdn.simpleicons.org/Cpanel",
    "CloudAMQP" => "/images/CloudAMQP.jpg",
    // A personal access token the bot uses to act as you where the app itself can't:
    // Dependabot/Depfu commands and approving pull requests on your behalf.
    "GitHub" => "/images/GitHub.png",
];
ksort($providers);

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $provider = $_POST['provider'] ?? "";
    $apiKey = $_POST['apiKey'] ?? "";
    if (!empty($provider) && !empty($apiKey)) {
        if (!array_key_exists($provider, $providers)) {
            logWarning(
                "User {userId} tried to add unknown integration {provider}",
                [
                    'userId' => $userId,
                    'provider' => $provider,
                ],
                'integrations'
            );
            $error = "Unknown provider selected.";
        } elseif (strlen($apiKey) < 10) {
            logNotice(
                "User {userId} submitted an invalid API key for integration {provider}",
                [
                    'userId' => $userId,
                    'provider' => $provider,
                ],
                'integrations'
            );
            $error = "Invalid API key for <strong>" . htmlspecialchars($provider) . "</strong>.";
        } else {
            $saveUrl = appendUserIdParam($gstracciniApiUrl."v1/integrations/", $userId);
            $saveResult = sendJsonToUpstream($saveUrl, 'POST', ['provider' => $provider, 'apiKey' => $apiKey], $apiHeaders);
            logIntegrationChange('add', $userId, $provider, $saveResult['httpCode']);
            if ($saveResult['httpCode'] === 200) {
                $message = "Integration for <strong>" . htmlspecialchars($provider) . "</strong> added successfully!";
            } else {
                $error = $saveResult['decoded']['error'] ?? "Failed to save integration for <strong>" . htmlspecialchars($provider) . "</strong>.";
            }
        }
    } else {
        $error = "Please select a provider and enter a valid API Key.";
    }
}

if (isset($_GET['remove'])) {
    $providerToRemove = $_GET['remove'];
    $deleteUrl = appendUserIdParam($gstracciniApiUrl."v1/integrations/".rawurlencode($providerToRemove)."/", $userId);
    $deleteResult = sendJsonToUpstream($deleteUrl, 'DELETE', null, $apiHeaders);
    logIntegrationChange('remove', $userId, $providerToRemove, $deleteResult['httpCode']);
    if ($deleteResult['httpCode'] === 200) {
        $message = "Integration for <strong>" . htmlspecialchars($providerToRemove) . "</strong> removed successfully!";
    } else {
        $error = $deleteResult['decoded']['error'] ?? "Failed to remove integration for <strong>" . htmlspecialchars($providerToRemove) . "</strong>.";
    }
}

$integrations = [];
$listUrl = appendUserIdParam($gstracciniApiUrl."v1/integrations/", $userId);
$listResult = sendJsonToUpstream($listUrl, 'GET', null, $apiHeaders);
if ($listResult['httpCode'] !== 200 || !is_array($listResult['decoded'])) {
    logWarning(
        "Could not list integrations for user {userId}: HTTP {httpCode}",
        [
            'userId' => $userId,
            'httpCode' => $listResult['httpCode'],
        ],
        'integrations'
    );
} else {
    foreach ($listResult['decoded'] as $integration) {
        $integrations[$integration['provider']] = [
            'maskedApiKey' => $integration['maskedApiKey'],
            'status' => $integration['status'],
            'lastUsage' => $integration['lastUsedAt'] ?? 'N/A',
            'lastError' => $integration['lastError'] ?? 'N/A',
        ];
    }
}

ksort($integrations);

/**
 * Shortens a masked API key for display so long tokens don't break the table layout.
 * Keeps the first and last characters, which are the ones that identify the key.
 */
function shortenMaskedKey(string $maskedKey, int $edge = 6): string
{
    if (mb_strlen($maskedKey) <= ($edge * 2) + 3) {
        return $maskedKey;
    }

    return mb_substr($maskedKey, 0, $edge) . '…' . mb_substr($maskedKey, -$edge);
}

$usedIntegrations = array_keys($integrations);

$availableProviders = array_filter($providers, function ($provider) use ($usedIntegrations) {
    return !in_array($provider, $usedIntegrations);
}, ARRAY_FILTER_USE_KEY);
?>
<!DOCTYPE html>
<html lang="en">

<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>GStraccini Bot | <?php echo $title; ?></title>
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css">
    <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0-beta3/css/all.min.css">
    <link rel="stylesheet" href="/static/user.css?v=<?php echo filemtime(__DIR__ . "/static/user.css"); ?>">
    <style>
        .account-nav .list-group-item {
            display: flex;
            align-items: center;
            gap: 8px;
            border-left: 3px solid transparent;
        }

        .account-nav .list-group-item.active {
            background-color: #eef4ff;
            color: #0d6efd;
            border-left-color: #0d6efd;
            font-weight: 600;
        }

        .integrations-table .api-key-cell {
            white-space: nowrap;
        }

        .integrations-table .last-error-cell {
            max-width: 20rem;
            overflow-wrap: anywhere;
        }
    </style>
</head>

<body>
    <?php require_once 'includes/header.php'; ?>
    <div class="container mt-5 mb-5">
        <h1 class="text-center">Integrations</h1>
        <p class="text-center">Manage your account integrations below.</p>

        <?php if (isset($message)): ?>
            <div class="alert alert-success alert-dismissible fade show" role="alert">
                <?php echo $message; ?>
                <button type="button" class="btn-close" data-bs-dismiss="alert" aria-label="Close"></button>
            </div>
        <?php endif; ?>
        <?php if (isset($error)): ?>
            <div class="alert alert-danger alert-dismissible fade show" role="alert">
                <?php echo $error; ?>
                <button type="button" class="btn-close" data-bs-dismiss="alert" aria-label="Close"></button>
            </div>
        <?php endif; ?>

        <div class="row">
            <div class="col-md-3 mb-4">
                <div class="list-group account-nav" id="integrationsTabs" role="tablist">
                    <a class="list-group-item list-group-item-action active" data-bs-toggle="list" href="#tab-add"
                        role="tab"><i class="fas fa-plus-circle"></i> Add Integration</a>
                    <a class="list-group-item list-group-item-action" data-bs-toggle="list" href="#tab-configured"
                        role="tab"><i class="fas fa-list"></i> Configured
                        <span class="badge text-bg-warning rounded-pill"><?php echo count($integrations); ?></span>
                    </a>
                </div>
            </div>

            <div class="col-md-9">
                <div class="tab-content">

                    <div class="tab-pane fade show active" id="tab-add" role="tabpanel">
                        <div class="card">
                            <div class="card-header">
                                <h3 class="h5 mb-0"><i class="fas fa-plus-circle"></i> Add Integration</h3>
                            </div>
                            <div class="card-body">
                                <?php if (count($availableProviders) === 0): ?>
                                    <div class="alert alert-warning fade show" role="alert">
                                        All providers are already configured
                                    </div>
                                <?php else: ?>
                                    <form action="integrations.php" method="POST" id="addIntegrationForm" novalidate>
                                        <div class="mb-3 position-relative">
                                            <label for="providerDropdown" class="form-label">Select Provider</label>
                                            <div class="dropdown">
                                                <button class="btn btn-secondary dropdown-toggle w-100" type="button"
                                                    id="providerDropdown" data-bs-toggle="dropdown"
                                                    aria-expanded="false">
                                                    Select a provider
                                                </button>
                                                <ul class="dropdown-menu w-100" aria-labelledby="providerDropdown">
                                                    <?php foreach ($availableProviders as $providerName => $logo): ?>
                                                        <a class="dropdown-item d-flex align-items-center"
                                                            data-value="<?php echo $providerName; ?>"
                                                            data-logo="<?php echo $logo; ?>">
                                                            <img src="<?php echo $logo; ?>"
                                                                alt="<?php echo $providerName; ?> logo"
                                                                class="provider-logo me-2" /> <?php echo $providerName; ?>
                                                        </a>
                                                    <?php endforeach; ?>
                                                    <input type="hidden" name="provider" id="providerSelect">
                                                </ul>
                                            </div>
                                        </div>
                                        <div class="mb-3 position-relative">
                                            <label for="apiKey" class="form-label">API Key</label>
                                            <div class="input-group">
                                                <input type="password" name="apiKey" id="apiKey" class="form-control"
                                                    placeholder="Enter API Key" aria-label="API Key">
                                                <span class="input-group-text" id="toggleVisibility">
                                                    <i class="fas fa-eye"></i>
                                                </span>
                                            </div>
                                            <div id="githubTokenHelp" class="form-text" style="display:none;">
                                                GStraccini-bot uses this token to act as you where a GitHub App
                                                can't: posting <code>@dependabot</code> and <code>@depfu</code>
                                                commands and approving pull requests on your behalf. Create a
                                                <a href="https://github.com/settings/personal-access-tokens/new"
                                                    target="_blank" rel="noopener noreferrer">fine-grained token</a>
                                                for the repositories where the bot is installed, with
                                                <strong>Contents</strong>, <strong>Issues</strong> and
                                                <strong>Pull requests</strong> set to read and write, or a classic
                                                token with the <code>repo</code> scope.
                                            </div>
                                            <div class="d-flex justify-content-between mt-2">
                                                <span id="badgeStatus" class="badge" style="display:none;"></span>
                                                <button class="btn btn-primary" id="saveBtn">Save API Key</button>
                                            </div>
                                        </div>
                                    </form>
                                <?php endif; ?>
                            </div>
                        </div>
                    </div>

                    <div class="tab-pane fade" id="tab-configured" role="tabpanel">
                        <div class="card">
                            <div class="card-header">
                                <h3 class="h5 mb-0"><i class="fas fa-list"></i> Configured Integrations
                                    <span
                                        class="badge text-bg-warning rounded-pill"><?php echo count($integrations); ?></span>
                                </h3>
                            </div>
                            <div class="card-body">
                                <?php if (count($integrations) === 0): ?>
                                    <p class="text-muted mb-0">You haven't configured any integrations yet. Add one
                                        from the "Add Integration" tab.</p>
                                <?php else: ?>
                                    <div class="table-responsive">
                                    <table class="table table-bordered align-middle integrations-table">
                                        <thead>
                                            <tr>
                                                <th>Provider</th>
                                                <th>API Key</th>
                                                <th>Status</th>
                                                <th>Last Usage</th>
                                                <th>Last Error</th>
                                                <th>Actions</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            <?php foreach ($integrations as $provider => $details): ?>
                                                <tr>
                                                    <td>
                                                        <img src="<?php echo htmlspecialchars($providers[$provider] ?? ''); ?>"
                                                            alt="<?php echo htmlspecialchars($provider); ?>" class="provider-logo">
                                                        <?php echo htmlspecialchars($provider); ?>
                                                    </td>
                                                    <?php $maskedApiKey = (string) ($details['maskedApiKey'] ?? ''); ?>
                                                    <td class="api-key-cell">
                                                        <code title="<?php echo htmlspecialchars($maskedApiKey); ?>"><?php echo htmlspecialchars(shortenMaskedKey($maskedApiKey)); ?></code>
                                                    </td>
                                                    <td>
                                                        <span
                                                            class="badge <?php echo $details['status'] === 'Validated' ? 'text-bg-success' : 'text-bg-secondary'; ?>">
                                                            <?php echo htmlspecialchars($details['status']); ?>
                                                        </span>
                                                    </td>
                                                    <td><?php echo htmlspecialchars($details['lastUsage']); ?></td>
                                                    <td class="last-error-cell"><?php echo htmlspecialchars($details['lastError']); ?></td>
                                                    <td>
                                                        <a href="integrations.php?remove=<?php echo urlencode($provider); ?>"
                                                            class="btn btn-danger btn-sm"><i class="fas fa-trash"></i>
                                                            Remove</a>
                                                    </td>
                                                </tr>
                                            <?php endforeach; ?>
                                        </tbody>
                                    </table>
                                    </div>
                                <?php endif; ?>
                            </div>
                        </div>
                    </div>

                </div>
            </div>
        </div>
    </div>

    <?php require_once "includes/footer.php"; ?>
    <script>
        $(document).ready(function () {
            $("#toggleVisibility").click(toggleVisibility);
            $("#saveBtn").click(saveIntegration);

            $(document).on('click', '.dropdown-item', function () {
                const selectedProvider = $(this).data('value');
                const providerLogo = $(this).data('logo');
                const providerName = $(this).data('value');

                $('#providerDropdown')
                    .html(
                        `<span class="provider-label">
                    <img src="${providerLogo}" alt="${providerName} Logo" class="provider-logo me-2" />
                    ${providerName}
                </span>`
                    );
                $('#providerSelect').val(selectedProvider);
                $('#githubTokenHelp').toggle(selectedProvider === 'GitHub');
                $('#apiKey').attr('placeholder', selectedProvider === 'GitHub' ? 'Enter personal access token' : 'Enter API Key');
            });
        });

        let isVisible = false;

        function toggleVisibility() {
            const input = $('#apiKey');
            const icon = $('#toggleVisibility i');

            if (isVisible) {
                input.attr('type', 'password');
                icon.removeClass('fa-eye-slash').addClass('fa-eye');
            } else {
                input.attr('type', 'text');
                icon.removeClass('fa-eye').addClass('fa-eye-slash');
            }
            isVisible = !isVisible;
        }

        function saveIntegration() {
            const provider = $('#providerSelect').val();
            const apiKey = $('#apiKey').val();

            if (!provider || apiKey.length < 10) {
                alert('Please select a provider and enter a valid API Key (minimum 8 characters).');
                return false;
            }

            $("#addIntegrationForm").submit();
        }
    </script>
</body>

</html>
