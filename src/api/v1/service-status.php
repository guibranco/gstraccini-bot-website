<?php

require_once "../../includes/api-guards.php";

ensureConfigurationFileExists("../../webhook.secrets.php", basename(__FILE__));
require_once "../../webhook.secrets.php";

/**
 * Performs an HTTP GET request and checks the response.
 *
 * @param string $url The URL to send the GET request to.
 * @return array An associative array with 'status' (Operational/Failure), 'lastUpdated' (HTTP Date header value)
 *               and 'version' (X-App-Version header value, or null when the service does not send it).
 * @throws Exception If the cURL request fails.
 */
function checkServiceHealth(string $url): array
{
    $curl = curl_init();

    curl_setopt_array($curl, [
        CURLOPT_URL => $url,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => true,
        CURLOPT_MAXREDIRS => 3,
        CURLOPT_HEADER => true,
        CURLOPT_TIMEOUT => 10,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_USERAGENT => getUserAgent(),
    ]);

    $response = curl_exec($curl);

    if ($response === false) {
        $error = curl_error($curl);
        throw new Exception('cURL error: ' . $error);
    }

    $headerSize = curl_getinfo($curl, CURLINFO_HEADER_SIZE);
    $headers = substr($response, 0, $headerSize);
    $body = substr($response, $headerSize);

    $httpCode = curl_getinfo($curl, CURLINFO_HTTP_CODE);

    $httpDate = null;
    $version = null;
    foreach (explode("\r\n", $headers) as $headerLine) {
        if ($httpDate === null && stripos($headerLine, 'Date:') === 0) {
            $rawDate = trim(substr($headerLine, strlen('Date:')));
            $timestamp = strtotime($rawDate);
            if ($timestamp !== false) {
                $httpDate = gmdate('Y-m-d h:i A T', $timestamp);
            }
        } elseif (stripos($headerLine, 'X-App-Version:') === 0) {
            $version = sanitizeVersion(substr($headerLine, strlen('X-App-Version:')));
        }
    }

    $status = ($httpCode === 200 && strtolower(trim($body)) === 'healthy') ? 'Operational' : 'Failure';

    $properties = [
        'url' => $url,
        'httpCode' => $httpCode,
        'status' => $status,
    ];
    if ($status === 'Failure') {
        logWarning("Health check of {url} reported {status} (HTTP {httpCode})", $properties, 'health-checks');
    } else {
        logDebug("Health check of {url} reported {status} (HTTP {httpCode})", $properties, 'health-checks');
    }

    return [
        'status' => $status,
        'lastUpdated' =>  $httpDate ?? 'Unknown',
        'version' => $version,
    ];
}

/**
 * Keeps only a plausible version string (e.g. 1.2.3, 1.2.3-beta.4+5) from an untrusted header value.
 *
 * @param string $rawVersion The raw header value.
 * @return string|null The trimmed version, or null when it is empty or not a version string.
 */
function sanitizeVersion(string $rawVersion): ?string
{
    $version = trim($rawVersion);

    return preg_match('/^[0-9A-Za-z.+\-]{1,64}$/', $version) === 1 ? $version : null;
}

/**
 * Runs a health check, logging and reporting a failure when the request itself fails.
 *
 * @param string $serviceName Human-readable service name, used in the logs.
 * @param string $url         The health-check URL.
 * @return array The checkServiceHealth() result, or a failure result.
 */
function checkServiceHealthSafely(string $serviceName, string $url): array
{
    try {
        return checkServiceHealth($url);
    } catch (Exception $e) {
        logError(
            "Health check of {service} at {url} failed: {error}",
            [
                'service' => $serviceName,
                'url' => $url,
                'error' => $e->getMessage(),
            ],
            'health-checks'
        );

        return [
            'status' => 'Failure',
            'lastUpdated' => gmdate('Y-m-d h:i A T'),
            'version' => null,
        ];
    }
}

$resultApi = checkServiceHealthSafely('API', $gstracciniApiUrl . "v1/health");
$resultService = checkServiceHealthSafely('GitHub Integration (Service)', $webhooksServiceUrl);
$resultProcessing = checkServiceHealthSafely('Webhook Processing', $webhooksProcessingUrl);
$resultDocs = checkServiceHealthSafely('Documentation', "https://docs.gstraccini.bot/docs/intro");

$date = new DateTime('now', new DateTimeZone('GMT'));
$services = [
    [
        'name' => 'API',
        'status' => $resultApi["status"],
        'lastUpdated' =>  $resultApi["lastUpdated"],
        'version' => $resultApi["version"]
    ],
    [
        'name' => 'Dashboard',
        'status' => 'Operational',
        'lastUpdated' => $date->format('Y-m-d h:i A T'),
        'version' => getAppVersion()
    ],
    [
        'name' => 'Documentation',
        'status' => 'Operational',
        'lastUpdated' => $resultDocs["lastUpdated"],
        'version' => $resultDocs["version"]
    ],
    [
        'name' => 'GitHub Integration (Service)',
        'status' => $resultService["status"],
        'lastUpdated' => $resultService["lastUpdated"],
        'version' => $resultService["version"]
    ],
    [
        'name' => 'GitHub Workflows',
        'status' => 'Operational',
        'lastUpdated' => $date->format('Y-m-d h:i A T'),
        'version' => null
    ],
    [
        'name' => 'Webhook Processing',
        'status' => $resultProcessing["status"],
        'lastUpdated' => $resultProcessing["lastUpdated"],
        'version' => $resultProcessing["version"]
    ]
];

header('Content-Type: application/json');
echo json_encode($services);
