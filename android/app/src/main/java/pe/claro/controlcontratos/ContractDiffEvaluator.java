package pe.claro.controlcontratos;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Evalúa diferencias entre el último snapshot conocido y la lista actual de contratos
 * para disparar alertas de "Nuevo contrato por entregar" o "Nueva regularización".
 * Clase pura Java (sin dependencias Android) para pruebas unitarias JUnit.
 */
public final class ContractDiffEvaluator {

    public static final class ContractRecord {
        public final String id;
        public final String clientName;
        public final String plan;
        public final String status;
        public final String reason;
        public final String dueDate;
        public final String nextDate;

        public ContractRecord(
                String id,
                String clientName,
                String plan,
                String status,
                String reason,
                String dueDate,
                String nextDate
        ) {
            this.id = safe(id);
            this.clientName = safe(clientName);
            this.plan = safe(plan);
            this.status = safe(status);
            this.reason = safe(reason);
            this.dueDate = safe(dueDate);
            this.nextDate = safe(nextDate);
        }
    }

    public static final class KnownState {
        public final String status;
        public final String nextDate;

        public KnownState(String status, String nextDate) {
            this.status = safe(status);
            this.nextDate = safe(nextDate);
        }
    }

    public static final class AlertItem {
        public final String tag;
        public final String title;
        public final String body;
        public final String tab;

        public AlertItem(String tag, String title, String body, String tab) {
            this.tag = tag;
            this.title = title;
            this.body = body;
            this.tab = tab;
        }
    }

    public static final class Result {
        public final List<AlertItem> alerts;
        public final Map<String, KnownState> nextKnown;

        public Result(List<AlertItem> alerts, Map<String, KnownState> nextKnown) {
            this.alerts = alerts;
            this.nextKnown = nextKnown;
        }
    }

    private ContractDiffEvaluator() {}

    public static Result evaluate(Map<String, KnownState> previousKnown, List<ContractRecord> currentList) {
        Map<String, KnownState> nextKnown = new LinkedHashMap<>();
        List<AlertItem> alerts = new ArrayList<>();

        if (currentList == null) {
            return new Result(alerts, nextKnown);
        }

        for (ContractRecord c : currentList) {
            if (c != null && !c.id.isEmpty()) {
                nextKnown.put(c.id, new KnownState(c.status, c.nextDate));
            }
        }

        // Primera sincronización sin baseline previo: solo guardamos estado sin spamear historial viejo
        if (previousKnown == null) {
            return new Result(alerts, nextKnown);
        }

        List<ContractRecord> newPending = new ArrayList<>();
        List<ContractRecord> newReg = new ArrayList<>();
        List<ContractRecord> updatedReg = new ArrayList<>();

        for (ContractRecord c : currentList) {
            if (c == null || c.id.isEmpty()) continue;
            KnownState prev = previousKnown.get(c.id);
            if (prev == null) {
                if ("pending".equals(c.status)) {
                    newPending.add(c);
                } else if ("not_delivered".equals(c.status)) {
                    newReg.add(c);
                }
            } else if (!prev.status.equals(c.status)) {
                if ("pending".equals(c.status)) {
                    newPending.add(c);
                } else if ("not_delivered".equals(c.status)) {
                    newReg.add(c);
                }
            } else if ("not_delivered".equals(c.status)
                    && !prev.nextDate.isEmpty()
                    && !c.nextDate.isEmpty()
                    && !prev.nextDate.equals(c.nextDate)) {
                updatedReg.add(c);
            }
        }

        if (newPending.size() == 1) {
            ContractRecord c = newPending.get(0);
            String detail = c.clientName + " (" + c.id + ")";
            if (!c.plan.isEmpty()) detail += " · " + c.plan;
            if (!c.dueDate.isEmpty()) detail += " · Vence " + c.dueDate;
            alerts.add(new AlertItem(
                    "cc_pending_" + c.id,
                    "Nuevo contrato por entregar",
                    detail,
                    "contracts"
            ));
        } else if (newPending.size() > 1) {
            ContractRecord first = newPending.get(0);
            alerts.add(new AlertItem(
                    "cc_pending_bulk",
                    newPending.size() + " nuevos contratos por entregar",
                    "Incluye " + first.clientName + " (" + first.id + ") y " + (newPending.size() - 1) + " más.",
                    "contracts"
            ));
        }

        if (newReg.size() == 1) {
            ContractRecord c = newReg.get(0);
            String detail = c.clientName + " (" + c.id + ") · "
                    + (c.reason.isEmpty() ? "Regularización pendiente" : c.reason);
            if (!c.nextDate.isEmpty()) detail += " · Compromiso " + c.nextDate;
            alerts.add(new AlertItem(
                    "cc_reg_" + c.id,
                    "Nueva regularización",
                    detail,
                    "regularization"
            ));
        } else if (newReg.size() > 1) {
            ContractRecord first = newReg.get(0);
            alerts.add(new AlertItem(
                    "cc_reg_bulk",
                    newReg.size() + " nuevas regularizaciones",
                    "Incluye " + first.clientName + " (" + first.id + ") y " + (newReg.size() - 1) + " más.",
                    "regularization"
            ));
        }

        if (updatedReg.size() == 1) {
            ContractRecord c = updatedReg.get(0);
            alerts.add(new AlertItem(
                    "cc_reg_date_" + c.id,
                    "Regularización actualizada",
                    c.clientName + " (" + c.id + ") · Nueva fecha compromiso: " + c.nextDate,
                    "regularization"
            ));
        }

        return new Result(alerts, nextKnown);
    }

    private static String safe(String v) {
        return v == null ? "" : v.trim();
    }
}
