<?php
// Start the session
session_start();

include("../config.php");

// Block unauthenticated access.
if (empty($_SESSION["auth_status"])) {
  header('Location: '.$siteUrl.'/admin/index.php');
  exit;
}
?>
<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8">
    <title>Amsat Status Dashboard</title>
    <link rel="stylesheet" href="<?php echo $siteUrl; ?>/admin/assets/global.css" media="screen">
  </head>
  <body>

    <h1>Amsat Status Dashboard</h1>

    <h2>Options</h2>

    <ul>
      <li><a href="<?php echo $siteUrl; ?>/admin/add_satellite.php">Add Satellite</a></li>
      <li><a href="<?php echo $siteUrl; ?>/admin/manage_satellites.php">Manage Satellites</a></li>
    </ul>

    <h2>The new admin</h2>
    <p>Sign in there with a passkey.</p>
    <ul>
      <li><a href="<?php echo $siteUrl; ?>/admin/dashboard">Dashboard</a></li>
      <li><a href="<?php echo $siteUrl; ?>/admin/gpdata-sync">GP data sync</a> (Sync now and recent runs; NORAD IDs come from the AMSAT GP feed)</li>
      <li><a href="<?php echo $siteUrl; ?>/admin/users">Users</a></li>
    </ul>

  </body>
</html>
