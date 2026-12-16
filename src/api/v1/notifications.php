<?php
/**
 * API endpoint for the signed-in user's notifications, scoped to their GitHub user id.
 *
 *   GET  /api/v1/notifications?status=unread|read|all   unread by default
 *   POST /api/v1/notifications/{sequence}/read           flags one as read
 */

require_once "../../includes/api-guards.php";

ensureConfigurationFileExists("../../webhook.secrets.php", basename(__FILE__));

require_once "../../webhook.secrets.php";
require_once "../../includes/session.php";

ensureAuthenticated($isAuthenticated, basename(__FILE__));

header('Content-Type: application/json');

$userId = getCurrentUserId();
$headers = ["X-Api-Key: $gstracciniApiKey"];
$segments = array_values(array_filter(explode('/', (string) parse_url(($_SERVER['REQUEST_URI'] ?? ''), PHP_URL_PATH))));
$resourceIndex = array_search('notifications', $segments, true);
$sequence = null;
$isReadAction = false;
if ($resourceIndex !== false) {
    $sequence = ($segments[($resourceIndex + 1)] ?? null);
    $isReadAction = (($segments[($resourceIndex + 2)] ?? null) === 'read');
}

$method = ($_SERVER['REQUEST_METHOD'] ?? 'GET');

if ($sequence !== null) {
    if ($isReadAction === false || ctype_digit($sequence) === false) {
        http_response_code(404);
        echo json_encode(['error' => 'Not Found']);
        exit();
    }

    if ($method !== 'POST') {
        http_response_code(405);
        header('Allow: POST');
        echo json_encode(['error' => 'Method Not Allowed']);
        exit();
    }

    // The upstream only flags the notification when it belongs to this user.
    $url = appendUserIdParam($gstracciniApiUrl."v1/notifications/".$sequence."/read/", $userId);
    $result = sendJsonToUpstream($url, 'POST', null, $headers);
    $httpCode = 502;
    if ($result['httpCode'] > 0) {
        $httpCode = $result['httpCode'];
    }

    http_response_code($httpCode);
    echo json_encode($result['decoded']);
    exit();
}//end if

if ($method !== 'GET') {
    http_response_code(405);
    header('Allow: GET');
    echo json_encode(['error' => 'Method Not Allowed']);
    exit();
}

$status = ($_GET['status'] ?? 'unread');
if (in_array($status, ['unread', 'read', 'all'], true) === false) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid status: use unread, read or all']);
    exit();
}

$url = (appendUserIdParam($gstracciniApiUrl."v1/notifications/", $userId).'&'.http_build_query(['status' => $status]));

proxyJsonFromUpstream($url, 'notifications', $headers);
