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
}
