package pe.claro.controlcontratos;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class UrlPolicyTest {

    @Test
    public void allowsOfficialAppPages() {
        assertTrue(UrlPolicy.isInAppUrl("https://clarocontroloperativo.github.io/controlcontratos/"));
        assertTrue(UrlPolicy.isInAppUrl("https://clarocontroloperativo.github.io/controlcontratos/index.html"));
        assertTrue(UrlPolicy.isInAppUrl("https://clarocontroloperativo.github.io/controlcontratos/admin.html"));
        assertTrue(UrlPolicy.isInAppUrl("https://clarocontroloperativo.github.io/controlcontratos"));
    }

    @Test
    public void rejectsInsecureOrForeignUrls() {
        assertFalse(UrlPolicy.isInAppUrl("http://clarocontroloperativo.github.io/controlcontratos/"));
        assertFalse(UrlPolicy.isInAppUrl("https://evil.example.com/controlcontratos/"));
        assertFalse(UrlPolicy.isInAppUrl("https://clarocontroloperativo.github.io/otro-repo/"));
        assertFalse(UrlPolicy.isInAppUrl("javascript:alert(1)"));
        assertFalse(UrlPolicy.isInAppUrl("file:///etc/passwd"));
        assertFalse(UrlPolicy.isInAppUrl(""));
        assertFalse(UrlPolicy.isInAppUrl(null));
    }

    @Test
    public void validatesSafeExternalSchemes() {
        assertTrue(UrlPolicy.isSafeExternalUrl("https://docs.google.com/spreadsheets/d/123"));
        assertTrue(UrlPolicy.isSafeExternalUrl("tel:+51999111222"));
        assertTrue(UrlPolicy.isSafeExternalUrl("mailto:soporte@ejemplo.pe"));
        assertFalse(UrlPolicy.isSafeExternalUrl("javascript:alert(1)"));
        assertFalse(UrlPolicy.isSafeExternalUrl("file:///sdcard/test"));
    }

    @Test
    public void validatesAllowedApiUrl() {
        assertTrue(UrlPolicy.isAllowedApiUrl("https://controlcontratos-api-809320098573.us-west2.run.app"));
        assertTrue(UrlPolicy.isAllowedApiUrl("https://controlcontratos-api-809320098573.us-west2.run.app/contracts"));
        assertFalse(UrlPolicy.isAllowedApiUrl("http://controlcontratos-api-809320098573.us-west2.run.app"));
        assertFalse(UrlPolicy.isAllowedApiUrl("https://evil.example.com/contracts"));
        assertFalse(UrlPolicy.isAllowedApiUrl(""));
        assertFalse(UrlPolicy.isAllowedApiUrl(null));
    }

    @Test
    public void opensApkDownloadsExternally() {
        String apkUrl = "https://clarocontroloperativo.github.io/controlcontratos/downloads/ContratosClaro-v1.4.0.apk";
        assertFalse(UrlPolicy.isInAppUrl(apkUrl));
        assertTrue(UrlPolicy.isSafeExternalUrl(apkUrl));
    }

    @Test
    public void validatesAllowedPushBrokerUrl() {
        assertTrue(UrlPolicy.isAllowedPushBrokerUrl("https://ntfy.sh"));
        assertTrue(UrlPolicy.isAllowedPushBrokerUrl("https://ntfy.sh/"));
        assertFalse(UrlPolicy.isAllowedPushBrokerUrl("http://ntfy.sh"));
        assertFalse(UrlPolicy.isAllowedPushBrokerUrl("https://evil.example.com"));
        assertFalse(UrlPolicy.isAllowedPushBrokerUrl(""));
        assertFalse(UrlPolicy.isAllowedPushBrokerUrl(null));
    }
}
