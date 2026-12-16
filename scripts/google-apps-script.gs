/**
 * Optional Google Sheets Logger for Vercel / Serverless deployments.
 *
 * Setup (2 minutes, 100% free):
 * 1. Open your Google Sheet and create a tab named "Inquiries" with row 1 headers:
 *    Timestamp | Name | Contact | Question | Answer | Status | MatchedFAQ
 * 2. Click Extensions -> Apps Script, paste this code, and save.
 * 3. Click Deploy -> New deployment -> Web app:
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 4. Copy the Web App URL and add it as GOOGLE_APPS_SCRIPT_WEBHOOK_URL in Vercel / .env.
 */
function doPost(e) {
  try {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Inquiries");
    if (!sheet) {
      sheet = SpreadsheetApp.getActiveSpreadsheet().insertSheet("Inquiries");
      sheet.appendRow(["Timestamp", "Name", "Contact", "Question", "Answer", "Status", "MatchedFAQ"]);
    }

    var data = JSON.parse(e.postData.contents || "{}");
    sheet.appendRow([
      data.timestamp || new Date().toISOString(),
      data.name || "",
      data.contact || "",
      data.question || "",
      data.answer || "",
      data.status || "",
      data.matched_faq_id || ""
    ]);

    return ContentService
      .createTextOutput(JSON.stringify({ ok: true }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
