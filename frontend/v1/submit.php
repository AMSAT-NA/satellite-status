<?php date_default_timezone_set('UTC'); ?>
<html>
<body>
<?php
 // Include files
include("config.php");
require_once __DIR__ . "/lib/status_api.php";

const PARSE_GRID_SQUARE_FROM_CALLSIGN = true;

$submit=$_REQUEST["SatSubmit"];
if ($submit)
{

 $SatName=getFormData("SatName");
 $SatReport=getFormData("SatReport", "");
 $SatMonth=getFormData("SatMonth");
 $SatDay=getFormData("SatDay");
 $SatYear=getFormData("SatYear");
 $SatTime=getFormData("SatTime");
 $SatCall=trim(getFormData("SatCall"));
 $SatGridSquare = standardizedGridSquare(trim(getFormData("SatGridSquare")));
 $Confirm=getFormData("Confirm");
 
 $callSignParser = new CallSignParser($SatCall);
 if (PARSE_GRID_SQUARE_FROM_CALLSIGN && $SatGridSquare == "" && $callSignParser -> baseCallSign() != "") {
     $SatCall = $callSignParser -> baseCallSign();
     $SatGridSquare = $callSignParser -> extractGridSquare();
 }
 
 $DisplayGridSquare = $SatGridSquare != "" ? $SatGridSquare : "* None entered *";

 // Error if sat name and report are empty
 if ($SatName == "" || $SatReport == "") {
   echo "<br><br><div style=\" font-family: Helvetica,Arial,sans-serif;padding: 10px; font-size:20px; width: 50%; margin: 0 auto; color: #a94442;background-color: #f2dede;border-color: #ebccd1;\">You appear to be missing either the Satellite Name or Status Report.</div>";
	echo "<br><br><center><a href=\"index.php\">Go back</a></center>";
	exit;
 }

 // Error if callsign is missing
 if ($SatCall == "") {
   echo "<br><br><div style=\" font-family: Helvetica,Arial,sans-serif;padding: 10px; font-size:20px; width: 50%; margin: 0 auto; color: #a94442;background-color: #f2dede;border-color: #ebccd1;\">You must enter a callsign.</div>";
   exit;
 }
 
 // Error if callsign doesn't look like a callsign
 if (!callSignIsValid($SatCall)) {
     echo "<br><br><div style=\" font-family: Helvetica,Arial,sans-serif;padding: 10px; font-size:20px; width: 50%; margin: 0 auto; color: #a94442;background-color: #f2dede;border-color: #ebccd1;\">The callsign you entered does not appear to be valid</div>";
     echo "<br><br><center><a href=\"index.php\">Go back</a></center>";
     exit;
 }
 
 // Error if the time isn't 24-hour H:MM or HH:MM. The form's text input
 // has a matching pattern attribute, but that's only a browser-side hint --
 // this is the authoritative check. A single-digit hour (9:05) is accepted
 // and padded to HH:MM (09:05) below, so everything downstream -- the
 // confirmation page, the confirm URL and the API -- sees two digits.
 if (!preg_match('/^([01]?\d|2[0-3]):([0-5]\d)$/', trim((string) $SatTime), $timeParts)) {
    echo "<br><br><div style=\" font-family: Helvetica,Arial,sans-serif;padding: 10px; font-size:20px; width: 50%; margin: 0 auto; color: #a94442;background-color: #f2dede;border-color: #ebccd1;\">The time heard you entered does not appear to be valid</div>";
    echo "<br><br><center><a href=\"index.php\">Go back</a></center>";
    exit;
 }
 $SatTime = sprintf('%02d:%s', (int) $timeParts[1], $timeParts[2]);
 [$SatHour, $SatMinute] = explode(':', $SatTime);

 // Issue #83: error if the date isn't a real calendar date (Nov 31,
 // Feb 29 outside a leap year). The form's day list only offers valid
 // days, but that's browser-side; this is the authoritative check, and it
 // runs before the confirmation page so the user sees why. The API's
 // api_parse_observation_time() would reject it too, but only after
 // "Yes", with a generic error.
 if (!ctype_digit((string) $SatYear) || !ctype_digit((string) $SatMonth) || !ctype_digit((string) $SatDay)
     || !checkdate((int) $SatMonth, (int) $SatDay, (int) $SatYear)) {
    echo "<br><br><div style=\" font-family: Helvetica,Arial,sans-serif;padding: 10px; font-size:20px; width: 50%; margin: 0 auto; color: #a94442;background-color: #f2dede;border-color: #ebccd1;\">The date heard you entered is not a valid calendar date</div>";
    echo "<br><br><center><a href=\"index.php\">Go back</a></center>";
    exit;
 }

 // Error if time/date submitted is in the future (Assumed to be UTC, as that is specified on the page)
 $SubmittedDateTime = $SatYear . "-" . $SatMonth . "-" . $SatDay . "T" . $SatHour . ":" . $SatMinute . ":00+0000";
 $CurrentDateTime = gmdate(DATE_ISO8601);
 if ($SubmittedDateTime > $CurrentDateTime) {
    echo "<br><br><div style=\" font-family: Helvetica,Arial,sans-serif;padding: 10px; font-size:20px; width: 50%; margin: 0 auto; color: #a94442;background-color: #f2dede;border-color: #ebccd1;\">The time heard you entered does not appear to be valid</div>";
    echo "<br><br><center><a href=\"index.php\">Go back</a></center>";
    exit;
 }

 // Error if grid square doesn't look like a grid square
 if ($SatGridSquare != "" && !gridSquareIsValid($SatGridSquare)) {
     echo "<br><br><div style=\" font-family: Helvetica,Arial,sans-serif;padding: 10px; font-size:20px; width: 50%; margin: 0 auto; color: #a94442;background-color: #f2dede;border-color: #ebccd1;\">The grid square you entered does not appear to be valid</div>";
     echo "<br><br><center><a href=\"index.php\">Go back</a></center>";
     exit;
 }

# Reject callsigns containing characters that aren't valid in amateur radio
# callsigns. Prepared statements below render this safe against SQL injection
# regardless; this remains as input validation.
 if(preg_match("/[\\\\\"~`=<>|'_+.,!@#\$%^&\*\(\)\{\}\[\]]/",$SatCall)){
    echo "<br><br><div style=\" font-family: Helvetica,Arial,sans-serif;padding: 10px; font-size:20px; width: 50%; margin: 0 auto; color: #a94442;background-color: #f2dede;border-color: #ebccd1;\">Only special characters - and / allowed in callsign.</div>";
    exit;
}

 $SatCall = substr($SatCall,0,14);

 // Check to see if the satellite name matches
 //
 // This block, together with the callsign/grid-square/future-time checks
 // above, duplicates api_validate_report_payload() in
 // api/v1/lib/report_input.php so a bad submission fails fast here
 // before the API is ever called. If you change validation rules there,
 // check whether this needs the same change.
 if($SatName != "") {
   // Issue #67: checked against the API catalog instead of MariaDB. The
   // catalog lookup also matches display names, so require the API name
   // the form sends. Case-insensitive, as the old query's collation was.
   $catalogResult = status_api_get($apiInternalUrl, 'catalog.php', ['name' => $SatName]);

   if ($catalogResult['status'] !== 200 && $catalogResult['status'] !== 404) {
     echo "<br><br><div style=\" font-family: Helvetica,Arial,sans-serif;padding: 10px; font-size:20px; width: 50%; margin: 0 auto; color: #a94442;background-color: #f2dede;border-color: #ebccd1;\">The report service is temporarily unavailable. Please try again in a few minutes.</div>";
     exit;
   }

   $catalogNames = array_map('strtoupper', array_column($catalogResult['body']['data'] ?? [], 'name'));
   if ($catalogResult['status'] !== 200 || !in_array(strtoupper($SatName), $catalogNames, true)) {
     echo "<br><br><div style=\" font-family: Helvetica,Arial,sans-serif;padding: 10px; font-size:20px; width: 50%; margin: 0 auto; color: #a94442;background-color: #f2dede;border-color: #ebccd1;\">Satellite Name does not match.</div>";
     exit;
   }
 }

 if($Confirm == "yes")
   {
     if($SatReport!="")
       {
         // Every submission is stored as its own report -- nothing is
         // replaced or deleted (Issue #24). Write goes through the API
         // (reports.php POST) instead of MySQL directly.
         $observationTime = sprintf('%04d-%02d-%02dT%02d:%02d:00Z', (int)$SatYear, (int)$SatMonth, (int)$SatDay, (int)$SatHour, (int)$SatMinute);

         $apiResult = submitReportToApi($apiInternalUrl, [
             'name' => $SatName,
             'report' => $SatReport,
             'callsign' => $SatCall,
             'grid_square' => $SatGridSquare,
             'observation_time' => $observationTime,
         ]);

         if ($apiResult['status'] !== 201) {
             echo "<br><br><div style=\" font-family: Helvetica,Arial,sans-serif;padding: 10px; font-size:20px; width: 50%; margin: 0 auto; color: #a94442;background-color: #f2dede;border-color: #ebccd1;\">Your report could not be submitted. Please try again.</div>";
             echo "<br><br><center><a href=\"index.php\">Go back</a></center>";
             exit;
         }

	 // PR #30: the API says whether this corrects an earlier report from
	 // the same callsign for the same satellite and 15-minute period (1.0
	 // showed the same notice when it deleted+replaced that report).
	 if (!empty($apiResult['body']['data']['correction'])) {
	     echo "<center><br>It appears that you have already made a report for this satellite for the selected time period.";
	     echo "<br>This report corrects the previous one.</center>";
	 }
	 echo "<br><br><center>Thank you for your submission</center>" ;
   ?>

   <?php
	 echo "<br><center><a href=index.php>Back to main page</a></center>";
       }
     else
       {
	 echo "<br><center><font color=red>Please return to the main page and select a value for \"Status Report\"</font><br><a href=index.php>main page</a></center>";
       }
   }
 else
   {
     echo "<center><b>You Entered:</b><br>";
     $DayOfWeek = date( "l" ,strtotime( sprintf("%s-%s-%s", $SatYear,$SatMonth,$SatDay)));
     printf("<table border=0><tr><td><b>Satellite</b></td><td>%s</td></tr><tr><td><b>Date</b></td><td>%s, %s-%s-%s</td></tr><tr><td><b>Time</b></td><td>%02d:%02d UTC", $SatName,$DayOfWeek,$SatMonth,$SatDay,$SatYear,(int)$SatHour,(int)$SatMinute);

     printf("</td></tr><tr><td><b>Callsign</b></td><td>%s</td></tr><tr><td><b>Grid Square</b></td><td>%s</td></tr><tr><td><b>Report</b></td><td>",$SatCall, $DisplayGridSquare);

     if($SatReport == "Heard")
       {
	 echo "Transponder/Repeater active";
       }
     else
       {
	 echo $SatReport;
       }
     echo "</td></tr></table>";
     echo "<br><b>Is this correct?</b>";
     $rawSubmitUrl = sprintf("%s?SatSubmit=yes&Confirm=yes&SatName=%s&SatYear=%s&SatMonth=%s&SatDay=%s&SatTime=%s&SatCall=%s&SatReport=%s&SatGridSquare=%s",
         $_SERVER['PHP_SELF'],$SatName,$SatYear,$SatMonth,$SatDay,$SatTime,strtoupper($SatCall),$SatReport, $SatGridSquare);
     $submitUrl = str_replace(" ", "+", $rawSubmitUrl);
     printf("<br><br><a href=%s>Yes</a>&nbsp &nbsp<a href=index.php>No</a>", $submitUrl);
     echo "<br><br><center>Please note that the data on this page is only as good as the data that is entered by you.  Before posting a report make absolutely sure that your data is correct.</center>";
   }



}
?>

<br>
<?php include __DIR__ . '/lib/footer.php'; ?>
</body>
</html>

<?php

// Common functions

/**
 * POSTs a report to the API's reports.php (Issue #24 -- submit.php no
 * longer writes to MySQL directly). Uses a stream context rather than
 * curl since the frontend Docker image doesn't install ext-curl.
 *
 * @param array $payload
 * @return array{status: int, body: mixed}
 */
function submitReportToApi($apiInternalUrl, $payload) {
    $context = stream_context_create([
        'http' => [
            'method' => 'POST',
            'header' => "Content-Type: application/json\r\nAccept: application/json\r\n",
            'content' => json_encode($payload),
            'timeout' => 10,
            'ignore_errors' => true, // so 4xx/5xx bodies are still readable below
        ],
    ]);

    $body = @file_get_contents(rtrim($apiInternalUrl, '/') . '/reports.php', false, $context);

    $status = 0;
    // http_get_last_response_headers() (PHP 8.4+): $http_response_header is
    // deprecated in PHP 8.5 and removed in PHP 9.
    foreach (http_get_last_response_headers() ?? [] as $header) {
        if (preg_match('#^HTTP/\S+\s+(\d{3})#', $header, $matches)) {
            $status = (int) $matches[1];
        }
    }

    return [
        'status' => $status,
        'body' => $body === false ? null : json_decode($body, true),
    ];
}

function getFormData($var, $default = null) {
    return ($val = getPost($var)) !== null
       ? $val : getGet($var, $default);
}

function getGet($var, $default = null) {
    return $_GET[$var] ?? $default;
}

function getPost($var, $default = null) {
    return $_POST[$var] ?? $default;
}

/**
 *
 * determines if a string is formatted like an amateur radio or SWL call sign
 * @param string $callSignComponent the call sign component to be vaildated
 * @return boolean true if $callsign conforms to known formatting for worldwide amateur
 * radio and SWL call signs; false otherwise
 */
function callSignComponentIsValid($callSignComponent) {
    if (strlen($callSignComponent) == 0) {
        return false;
    }
    
    $isAlNum = preg_match("/^[a-zA-Z0-9]+$/", $callSignComponent);
    $hasDigit = preg_match("/[0-9]/", $callSignComponent);
    $hasLetter = preg_match("/[a-zA-Z]/", $callSignComponent);
    $validSeparatorPosition = !preg_match("/^\D\D\D/", $callSignComponent) || preg_match("/^onl/i", $callSignComponent);
    $usWithTwoDigits = preg_match("/^[kwKW]\D*\d\D*\d/", $callSignComponent)
    || preg_match("/^[nN]\d\D*\d/", $callSignComponent)
    || preg_match("/^[nN][a-km-zA-KM-Z]\D*\d\D*\d/", $callSignComponent);
    $pmWithMoreThanOneDigit = preg_match("/^pm\d\d+/i", $callSignComponent);
    $callTooLong = strlen($callSignComponent) > 10
    || (strlen($callSignComponent) > 6 &&
        !(
            preg_match("/^i\d{5}[a-zA-Z][a-zA-Z]$/", $callSignComponent) // i12345AB is an Italian SWL callsign
            || preg_match("/^nl\d{5}$/i", $callSignComponent) // NL12345 is Dutch SWL call
            || preg_match("/^pa\d{5}$/i", $callSignComponent) // PA12345 is a SWL call
            || preg_match("/^onl\d{4,5}$/i", $callSignComponent) // ONL1234 or ONL12345is a SWL call
            || preg_match("/^oe\d{4,8}$/i", $callSignComponent) // OE60200755 is Austrian SWL Call
            || preg_match("/^vk\d[f][a-zA-Z]{3}$/i", $callSignComponent) // Australian "Foundation" licenses
            )
        );
    $callTooShort = strlen($callSignComponent) < 4;
    
    return $isAlNum && $hasDigit && $hasLetter && $validSeparatorPosition
    && !$usWithTwoDigits && !$pmWithMoreThanOneDigit
    && !$callTooLong && !$callTooShort;
    
}

/**
 * determines if a string is formatted like an amateur radio or SWL call sign, allowing for a multi-component call sign
 * @author Ed Little KN6DBC, based on Perl code from Paul Williamson KB5MU
 * @param string $callSign the call sign to be validated
 * @return boolean true if any component of $callsign (delimited by "/" or "-") conforms to known
 * formatting for worldwide amateur radio and SWL call signs; false otherwise
 */
function callSignIsValid($callSign) {
    if (strlen($callSign) == 0) {
        return false;
    }
    
    $components = preg_split("/[-\/]/", $callSign);
    
    $result = false;
    
    for ($i = 0, $len = sizeOf($components); $i < $len; $i++) {
        if (callSignComponentIsValid($components[$i])) {
            $result = true;
            break;
        }
    }
    
    return $result;
}

/**
 * determines if a grid square conforms to either the field-square convention
 * or the field-square-subsquare convention
 * @param string $gridSquare
 * @return number 1 if $gridSquare confoms to one of the conventions; 0 if not; false if an error occurrs
 */
function gridSquareIsValid($gridSquare) {
    return preg_match("/^[A-Ra-r]{2}[0-9]{2}([a-xA-X]{2})?$/", $gridSquare);
}

/**
 * generates a string following the conventions for naming Maidenhead grid 
 * squares: capitalized field, lowercase sub-square
 * @param string $gridSquare the grid square
 * @return string a grid square generated by converting the characters in 
 * $gridSquare to conventional capitalization
 */
function standardizedGridSquare($gridSquare) {
    $result = "";
    
    for ($i = 0, $len = strlen($gridSquare); $i < $len; $i++) {
        $nextChar = $gridSquare[$i];
        if ($i < 2) { // field
            $nextChar = strtoupper($nextChar);
        } else if ($i >= 4) { // sub-square
            $nextChar = strtolower($nextChar);
        }
        $result = $result . $nextChar;
    }
    
    return $result;
}

/**
 * class for extracting a grid square from a call sign
 * @author Edward Little
 *
 */
class CallSignParser {
    // Declared explicitly: PHP 8.2+ deprecates creating properties on the
    // fly (and PHP 9 is expected to make it an error). Issue #53.
    private $callSign;

    private function delimitersRegex() {
        return "/[-\/]/";
    }
    
    public function __construct($callSign) {
        $this -> callSign = $callSign;
    }
    
    /**
     * gets the grid square from the call sign
     * @return string if the last slash- or hyphen-delimited component of an extended 
     * call sign looks like a grid square, the last component; otherwise an empty string
     */
    public function extractGridSquare() {
        $result = "";
        
        $components = preg_split($this -> delimitersRegex(), $this -> callSign);
        $len = sizeOf($components);
        if ($len > 1) {
            $lastComponent = $components[$len - 1];
            if (gridSquareIsValid($lastComponent)) {
                $result = standardizedGridSquare($lastComponent);
            }
        }
        
        return $result;
    }
    
    /**
     * gets the call sign with the grid square component removed
     * @return string the call sign with the last slash- or hyphen-delimited component 
     * removed if the last component looks like a grid square; the whole call sign 
     * if not; or a blank string if the call sign can not be parsed (e. g. if the entire
     * call sign string is made up of slashes and hyphens)
     */
    public function baseCallSign() {
        $result = $this -> callSign;
        
        $gridSquare = $this -> extractGridSquare();
        if ($gridSquare != "" && $this -> callSign != "") {
            $initialLength = strlen($this -> callSign) - strlen($gridSquare);
            $baseWithLastDelimiter = substr($this -> callSign, 0, $initialLength);
            $lastCallsignCharIndex = null;
            for ($i = $initialLength - 1; $i >= 0; $i--) {
                if (!preg_match($this -> delimitersRegex(), $baseWithLastDelimiter[$i])) {
                    $lastCallsignCharIndex = $i;
                    break;
                }
            }
            $result = $lastCallsignCharIndex != null
            ? substr($this -> callSign, 0, $lastCallsignCharIndex + 1)
                : "";
        }
        
        return callSignIsValid($result) ? $result : "";
    }    
}

?>
