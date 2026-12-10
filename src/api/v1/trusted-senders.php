<?php
/**
 * API endpoint for the signed-in user's trusted pull request senders: GitHub
 * logins whose pull requests the bot automatically reviews and merges once
 * every check passes.
 *
 *   GET    /api/v1/trusted-senders           built-in and user-added senders
 *   POST   /api/v1/trusted-senders           {"login": "renovate[bot]"}
 *   DELETE /api/v1/trusted-senders/{login}   removes a user-added sender
 */

require_once "../../includes/api-guards.php";

ensureConfigurationFileExists("../../webhook.secrets.php", basename(__FILE__));

require_once "../../webhook.secrets.php";
require_once "../../includes/session.php";

ensureAuthenticated($isAuthenticated, basename(__FILE__));

header('Content-Type: application/json');

/**
 * Logs a request by the signed-in user to add or remove a trusted sender.
 * The level follows the upstream status, so failed attempts are not logged as changes.
 *
 * @param string      $action   "add" or "remove".
 * @param int|null    $userId   The GitHub user id.
 * @param string|null $login    The sender's login.
 * @param int         $httpCode The upstream HTTP status code.
 * @return void
 */
function logTrustedSenderChange(string $action, ?int $userId, ?string $login, int $httpCode): void
{
    logEvent(
        getLogLevelForHttpStatus($httpCode),
        "User {userId} requested to {action} trusted sender {login}: HTTP {httpCode}",
        [
            'userId' => $userId,
            'action' => $action,
            'login' => $login,
            'httpCode' => $httpCode,
        ],
        'account'
    );
}

$userId = getCurrentUserId();
$headers = ["X-Api-Key: $gstracciniApiKey"];
$segments = array_values(array_filter(explode('/', (string) parse_url(($_SERVER['REQUEST_URI'] ?? ''), PHP_URL_PATH))));
$resourceIndex = array_search('trusted-senders', $segments, true);
$loginSegment = null;
if ($resourceIndex !== false && isset($segments[$resourceIndex + 1]) === true) {
    $loginSegment = rawurldecode($segments[$resourceIndex + 1]);
}

$method = ($_SERVER['REQUEST_METHOD'] ?? 'GET');

if ($method === 'GET' && $loginSegment === null) {
    proxyJsonFromUpstream(appendUserIdParam($gstracciniApiUrl."v1/trusted-senders/", $userId), 'trusted senders', $headers);
    exit();
}

if ($method === 'POST' && $loginSegment === null) {
    $body = json_decode(file_get_contents('php://input'), true);
    $login = is_array($body) && is_string($body['login'] ?? null) ? $body['login'] : '';
    $result = sendJsonToUpstream(appendUserIdParam($gstracciniApiUrl."v1/trusted-senders/", $userId), 'POST', ['login' => $login], $headers);
    logTrustedSenderChange('add', $userId, sanitizeInputForLog($login), $result['httpCode']);
    http_response_code($result['httpCode'] > 0 ? $result['httpCode'] : 502);
    echo json_encode($result['decoded']);
    exit();
}

if ($method === 'DELETE' && $loginSegment !== null && $loginSegment !== '') {
    $url = appendUserIdParam($gstracciniApiUrl."v1/trusted-senders/".rawurlencode($loginSegment)."/", $userId);
    $result = sendJsonToUpstream($url, 'DELETE', null, $headers);
    logTrustedSenderChange('remove', $userId, sanitizeInputForLog($loginSegment), $result['httpCode']);
    http_response_code($result['httpCode'] > 0 ? $result['httpCode'] : 502);
    echo json_encode($result['decoded']);
    exit();
}

http_response_code(405);
header('Allow: '.($loginSegment === null ? 'GET, POST' : 'DELETE'));
echo json_encode(['error' => 'Method Not Allowed']);
