package pe.claro.controlcontratos;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

public class ContractDiffEvaluatorTest {

    @Test
    public void firstSyncDoesNotSpamOldContracts() {
        ContractDiffEvaluator.ContractRecord c1 = new ContractDiffEvaluator.ContractRecord(
                "CTR-100", "Juan Pérez", "Max 69.90", "pending", "", "2026-12-30", ""
        );
        ContractDiffEvaluator.Result res = ContractDiffEvaluator.evaluate(null, Collections.singletonList(c1));
        assertTrue(res.alerts.isEmpty());
        assertEquals(1, res.nextKnown.size());
        assertEquals("pending", res.nextKnown.get("CTR-100").status);
    }

    @Test
    public void notifiesSingleNewPendingContractWithoutCtrCode() {
        Map<String, ContractDiffEvaluator.KnownState> prev = new LinkedHashMap<>();
        ContractDiffEvaluator.ContractRecord c1 = new ContractDiffEvaluator.ContractRecord(
                "CTR-101", "María López", "Max 95.90", "pending", "", "2026-12-30", ""
        );
        ContractDiffEvaluator.Result res = ContractDiffEvaluator.evaluate(prev, Collections.singletonList(c1));
        assertEquals(1, res.alerts.size());
        assertEquals("Nuevo contrato por entregar", res.alerts.get(0).title);
        assertEquals("contracts", res.alerts.get(0).tab);
        assertTrue(res.alerts.get(0).body.contains("María López"));
        assertFalse(res.alerts.get(0).body.contains("CTR-"));
    }

    @Test
    public void notifiesNewRegularizationAndDateUpdateWithoutCtrCode() {
        Map<String, ContractDiffEvaluator.KnownState> prev = new LinkedHashMap<>();
        prev.put("CTR-102", new ContractDiffEvaluator.KnownState("pending", ""));
        prev.put("CTR-103", new ContractDiffEvaluator.KnownState("not_delivered", "2026-12-31"));

        ContractDiffEvaluator.ContractRecord c2 = new ContractDiffEvaluator.ContractRecord(
                "CTR-102", "Carlos Ruiz", "Max 69.90", "not_delivered", "Falta firma / huella", "2026-12-30", "2027-01-02"
        );
        ContractDiffEvaluator.ContractRecord c3 = new ContractDiffEvaluator.ContractRecord(
                "CTR-103", "Lucía Díaz", "Hogar 100", "not_delivered", "Cliente ausente", "2026-12-30", "2027-01-05"
        );

        ContractDiffEvaluator.Result res = ContractDiffEvaluator.evaluate(prev, Arrays.asList(c2, c3));
        assertEquals(2, res.alerts.size());
        assertEquals("Nueva regularización", res.alerts.get(0).title);
        assertEquals("regularization", res.alerts.get(0).tab);
        assertFalse(res.alerts.get(0).body.contains("CTR-"));
        assertEquals("Regularización actualizada", res.alerts.get(1).title);
        assertEquals("regularization", res.alerts.get(1).tab);
        assertFalse(res.alerts.get(1).body.contains("CTR-"));
    }

    @Test
    public void groupsBulkNewPendingContractsWithoutCtrCode() {
        Map<String, ContractDiffEvaluator.KnownState> prev = new LinkedHashMap<>();
        ContractDiffEvaluator.ContractRecord c1 = new ContractDiffEvaluator.ContractRecord(
                "CTR-201", "Ana Torres", "Max 69.90", "pending", "", "2026-12-30", ""
        );
        ContractDiffEvaluator.ContractRecord c2 = new ContractDiffEvaluator.ContractRecord(
                "CTR-202", "Luis Vega", "Max 79.90", "pending", "", "2026-12-30", ""
        );

        ContractDiffEvaluator.Result res = ContractDiffEvaluator.evaluate(prev, Arrays.asList(c1, c2));
        assertEquals(1, res.alerts.size());
        assertEquals("2 nuevos contratos por entregar", res.alerts.get(0).title);
        assertEquals("contracts", res.alerts.get(0).tab);
        assertFalse(res.alerts.get(0).body.contains("CTR-"));
    }

    @Test
    public void unchangedContractsProduceNoAlerts() {
        Map<String, ContractDiffEvaluator.KnownState> prev = new LinkedHashMap<>();
        prev.put("CTR-300", new ContractDiffEvaluator.KnownState("pending", ""));
        ContractDiffEvaluator.ContractRecord c1 = new ContractDiffEvaluator.ContractRecord(
                "CTR-300", "Pedro Rojas", "Max 69.90", "pending", "", "2026-12-30", ""
        );
        ContractDiffEvaluator.Result res = ContractDiffEvaluator.evaluate(prev, Collections.singletonList(c1));
        assertTrue(res.alerts.isEmpty());
    }
}
