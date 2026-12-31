// server.ts
import dotenv from "dotenv";
import express2 from "express";
import fs2 from "node:fs";
import path2 from "node:path";
import { fileURLToPath } from "node:url";
import { z as z3 } from "zod";

// server/ai/provider.ts
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";

// server/ai/analytics.ts
function asObj(val) {
  return val && typeof val === "object" && !Array.isArray(val) ? val : null;
}
function asArr(val) {
  return Array.isArray(val) ? val.filter((x) => x && typeof x === "object") : [];
}
function fmtCurrency(n, currency) {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 2 }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
}
function computeDeterministicAnalytics(companyContext) {
  const org = asObj(companyContext.organization);
  const currency = typeof org?.currency === "string" ? org.currency : "USD";
  const fin = asObj(companyContext.finance);
  const inv = asObj(companyContext.inventory);
  const sales = asObj(companyContext.salesAndCrm);
  const proj = asObj(companyContext.projects);
  const accounting = asObj(companyContext.accounting);
  const txCount = Number(fin?.recordCount ?? 0);
  const invCount = Number(fin?.invoiceCount ?? 0);
  const skuCount = Number(inv?.totalItems ?? 0);
  const salesCount = Number(sales?.completedOrders ?? 0) + Number(sales?.openLeadsCount ?? 0);
  const taskCount = Number(proj?.totalTasks ?? 0);
  const totalRecords = txCount + invCount + skuCount + salesCount + taskCount;
  const confidence = totalRecords >= 20 ? "high" : totalRecords >= 5 ? "moderate" : "insufficient_data";
  const confidenceReason = confidence === "high" ? `Grounded in ${totalRecords} authorized operational records across connected modules.` : confidence === "moderate" ? `Grounded in ${totalRecords} records. Add more historical periods for stronger trend confidence.` : `Only ${totalRecords} authorized records exist; conclusions are limited to direct facts without trend claims.`;
  const anomalies = [];
  const reorderPlan = [];
  const estimates = [];
  if (fin) {
    const revenue = Number(fin.totalRevenue ?? 0);
    const expenses = Number(fin.totalExpenses ?? 0);
    const netProfit = Number(fin.netProfit ?? 0);
    const outstanding = Number(fin.outstandingInvoicesAmount ?? 0);
    const overdueCount = Number(fin.overdueInvoicesCount ?? 0);
    if (txCount > 0 && netProfit < 0) {
      anomalies.push({
        id: "fin_negative_margin",
        severity: "high",
        module: "finance",
        title: "Negative net cash operating result",
        evidence: `Expenses (${fmtCurrency(expenses, currency)}) exceed revenue (${fmtCurrency(revenue, currency)}) by ${fmtCurrency(Math.abs(netProfit), currency)}.`,
        recommendedAction: "Audit largest expense categories and accelerate overdue receivable collections."
      });
    }
    if (overdueCount > 0) {
      anomalies.push({
        id: "fin_overdue_invoices",
        severity: overdueCount >= 3 ? "high" : "medium",
        module: "finance",
        title: `${overdueCount} overdue customer invoice(s)`,
        evidence: `Total open receivable balance stands at ${fmtCurrency(outstanding, currency)}.`,
        recommendedAction: "Prioritize collection reminders starting with oldest ageing buckets."
      });
    }
    const budgets = asArr(fin.budgets);
    for (const b of budgets) {
      const limit = Number(b.limit ?? 0);
      const spent = Number(b.spent ?? 0);
      if (limit > 0 && spent > limit) {
        const pct = Math.round((spent - limit) / limit * 100);
        anomalies.push({
          id: `fin_budget_${String(b.category || b.name || "cat")}`,
          severity: pct >= 20 ? "high" : "medium",
          module: "finance",
          title: `Budget exceeded: ${String(b.category || b.name || "Category")}`,
          evidence: `Spent ${fmtCurrency(spent, currency)} vs limit ${fmtCurrency(limit, currency)} (+${pct}%).`,
          recommendedAction: "Review discretionary spending or approve a formal budget adjustment."
        });
      }
    }
    const topCats = asArr(fin.topExpenseCategories);
    if (topCats.length >= 3) {
      const amounts = topCats.map((c) => Number(c.amount ?? 0)).filter((n) => n > 0).sort((a, b) => a - b);
      const median = amounts[Math.floor(amounts.length / 2)] || 0;
      const top = topCats[0];
      const topAmt = Number(top?.amount ?? 0);
      if (median > 0 && topAmt > median * 2.5) {
        anomalies.push({
          id: "fin_expense_concentration",
          severity: "medium",
          module: "finance",
          title: `Expense concentration in ${String(top?.category || "top category")}`,
          evidence: `${fmtCurrency(topAmt, currency)} is ${(topAmt / median).toFixed(1)}\xD7 the median category spend (${fmtCurrency(median, currency)}).`,
          recommendedAction: "Verify recurring contracts and confirm line-item accuracy."
        });
      }
    }
  }
  if (accounting && accounting.trialBalanceBalanced === false) {
    anomalies.push({
      id: "acc_unbalanced_tb",
      severity: "high",
      module: "finance",
      title: "Trial balance out of balance",
      evidence: "Posted journal debits and credits do not match.",
      recommendedAction: "Inspect recent journal entries and apply correcting reversing entries immediately."
    });
  }
  if (inv) {
    const lowItems = asArr(inv.lowStockItems);
    for (const item of lowItems.slice(0, 8)) {
      const onHand = Math.max(0, Number(item.stockQty ?? 0));
      const reorderLevel = Math.max(1, Number(item.reorderLevel ?? 0));
      const unitCost = Math.max(0, Number(item.costPrice ?? 0));
      const recommendedOrderQty = Math.max(1, Math.ceil(reorderLevel * 2 - onHand));
      reorderPlan.push({
        sku: String(item.sku || "SKU"),
        name: String(item.name || "Item"),
        onHand,
        reorderLevel,
        recommendedOrderQty,
        estimatedRestockCost: Number((recommendedOrderQty * unitCost).toFixed(2))
      });
    }
    if (lowItems.length > 0) {
      anomalies.push({
        id: "inv_low_stock",
        severity: lowItems.some((i) => Number(i.stockQty ?? 0) === 0) ? "high" : "medium",
        module: "inventory",
        title: `${lowItems.length} product(s) at or below reorder threshold`,
        evidence: lowItems.slice(0, 3).map((i) => `${String(i.name || i.sku)} (${String(i.stockQty ?? 0)})`).join(", "),
        recommendedAction: "Issue purchase orders for zero-stock and high-velocity items."
      });
    }
  }
  if (proj && Number(proj.overdueTasks ?? 0) > 0) {
    anomalies.push({
      id: "ops_overdue_tasks",
      severity: Number(proj.overdueTasks) >= 4 ? "high" : "medium",
      module: "projects",
      title: `${Number(proj.overdueTasks)} overdue project task(s)`,
      evidence: `Task completion rate is ${Number(proj.completionPct ?? 0)}%.`,
      recommendedAction: "Reassign blocked tasks or revise milestone deadlines with project owners."
    });
  }
  if (sales && Number(sales.weightedPipeline ?? 0) > 0) {
    estimates.push({
      metric: "Probability-Weighted Open Pipeline",
      basis: `${Number(sales.openLeadsCount ?? 0)} open CRM opportunities`,
      estimatedValue: fmtCurrency(Number(sales.weightedPipeline), currency),
      confidence: Number(sales.openLeadsCount ?? 0) >= 5 ? "moderate" : "insufficient_data",
      caveat: "Estimate based on deal probabilities entered by sales staff; not guaranteed revenue."
    });
  }
  if (reorderPlan.length > 0) {
    const restockTotal = reorderPlan.reduce((sum, r) => sum + r.estimatedRestockCost, 0);
    estimates.push({
      metric: "Estimated Restock Capital Needed",
      basis: `2\xD7 reorder buffer across ${reorderPlan.length} low-stock SKU(s)`,
      estimatedValue: fmtCurrency(restockTotal, currency),
      confidence: "moderate",
      caveat: "Derived from recorded unit cost prices; excludes freight, tax, and supplier discounts."
    });
  }
  return {
    confidence,
    confidenceReason,
    recordCountAnalyzed: totalRecords,
    anomalies: anomalies.slice(0, 10),
    reorderPlan,
    estimates
  };
}

// server/ai/orchestrator.ts
var SPECIALISTS = {
  executive: {
    id: "executive",
    label: "Executive Briefing",
    description: "Cross-functional KPI summary, risks, and strategic priorities",
    focusPrompt: "Synthesize cross-module company performance concisely for leadership. Highlight top risks and highest-leverage next steps.",
    actionTier: "READ"
  },
  finance: {
    id: "finance",
    label: "Finance Controller",
    description: "Cash flow, P&L, budgets, AR/AP ageing, and journal balance",
    focusPrompt: "Analyze revenue, expenses, net margin, receivables, overdue invoices, budgets, and double-entry balance status with exact numbers.",
    actionTier: "PREPARE"
  },
  sales: {
    id: "sales",
    label: "Sales & CRM Analyst",
    description: "Pipeline value, win rates, average order size, and retention",
    focusPrompt: "Evaluate sales orders, pipeline conversion, weighted forecast, customer repeat rate, and follow-up opportunities.",
    actionTier: "PREPARE"
  },
  inventory: {
    id: "inventory",
    label: "Inventory Planner",
    description: "Valuation, low-stock alerts, SKUs, and reorder priorities",
    focusPrompt: "Identify stockout risks, reorder quantities, slow-moving or high-value categories, and cost vs retail valuation.",
    actionTier: "PREPARE"
  },
  hr: {
    id: "hr",
    label: "People Operations",
    description: "Headcount, attendance, leave queue, and admin-only payroll",
    focusPrompt: "Summarize workforce health, department staffing, attendance rate, and pending leave. Never speculate about restricted payroll if omitted.",
    actionTier: "READ"
  },
  operations: {
    id: "operations",
    label: "Operations & Projects",
    description: "Procurement, supplier performance, project budgets, and tasks",
    focusPrompt: "Audit open purchase orders, supplier unpaid balances, project budget utilization, task completion, and overdue milestones.",
    actionTier: "PREPARE"
  },
  reporting: {
    id: "reporting",
    label: "Report Writer",
    description: "Formal management report drafts grounded in verified records",
    focusPrompt: "Produce a crisp, board-ready management report structured around verified figures, variances, risks, and recommended actions.",
    actionTier: "READ"
  }
};
function classifySpecialist(question, requested = "auto") {
  if (requested !== "auto" && requested in SPECIALISTS) {
    return requested;
  }
  const q = question.toLowerCase();
  if (/(report|board|monthly summary|annual summary|management summary|memo)/.test(q)) return "reporting";
  if (/(revenue|expense|profit|loss|p&l|margin|cash|invoice|overdue|budget|journal|debit|credit|ageing|aging|receivable|payable|balance sheet|trial balance)/.test(q)) return "finance";
  if (/(stock|inventory|sku|reorder|warehouse|shortage|product|valuation|restock)/.test(q)) return "inventory";
  if (/(sale|sales|lead|pipeline|win rate|crm|customer|deal|quote|quotation|retention)/.test(q)) return "sales";
  if (/(employee|staff|headcount|attendance|leave|payroll|salary|hr|performance review|department)/.test(q)) return "hr";
  if (/(project|task|deadline|supplier|procurement|purchase order|\bpo\b|vendor|milestone|workflow)/.test(q)) return "operations";
  return "executive";
}
function asObj2(val) {
  return val && typeof val === "object" && !Array.isArray(val) ? val : null;
}
function asArr2(val) {
  return Array.isArray(val) ? val.filter((x) => x && typeof x === "object") : [];
}
function fmtNum(val, currency) {
  const n = typeof val === "number" && Number.isFinite(val) ? val : 0;
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 2 }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
}
function runAuthorizedTools(specialist, companyContext) {
  const org = asObj2(companyContext.organization);
  const currency = typeof org?.currency === "string" ? org.currency : "USD";
  const toolTrace = [];
  const verifiedFigures = [];
  const references = [];
  const deterministicFacts = {};
  const fin = asObj2(companyContext.finance);
  const inv = asObj2(companyContext.inventory);
  const sales = asObj2(companyContext.salesAndCrm);
  const proc = asObj2(companyContext.procurement);
  const proj = asObj2(companyContext.projects);
  const hr = asObj2(companyContext.humanResources);
  const accounting = asObj2(companyContext.accounting);
  const runFinanceTool = () => {
    const t0 = Date.now();
    if (!fin) {
      toolTrace.push({ tool: "finance.summarize_ledger", module: "finance", status: "restricted", summary: "Caller role does not have finance read access.", durationMs: Date.now() - t0 });
      return;
    }
    const txCount = Number(fin.recordCount ?? 0);
    const invCount = Number(fin.invoiceCount ?? 0);
    const status = txCount === 0 && invCount === 0 ? "empty" : "ok";
    verifiedFigures.push(
      { label: "Total Revenue", value: fmtNum(fin.totalRevenue, currency), source: "transactions" },
      { label: "Total Expenses", value: fmtNum(fin.totalExpenses, currency), source: "transactions" },
      { label: "Net Profit / (Loss)", value: fmtNum(fin.netProfit, currency), source: "transactions" },
      { label: "Outstanding Receivables", value: fmtNum(fin.outstandingInvoicesAmount, currency), source: "invoices" }
    );
    deterministicFacts.finance = {
      revenue: fin.totalRevenue,
      expenses: fin.totalExpenses,
      netProfit: fin.netProfit,
      profitMarginPct: fin.profitMarginPct,
      overdueInvoicesCount: fin.overdueInvoicesCount,
      outstandingInvoicesCount: fin.outstandingInvoicesCount,
      topExpenseCategories: fin.topExpenseCategories,
      budgetsExceeded: asArr2(fin.budgets).filter((b) => Number(b.spent ?? 0) > Number(b.limit ?? 0)).length
    };
    const overdueList = asArr2(fin.overdueInvoices);
    for (const o of overdueList.slice(0, 4)) {
      references.push({
        label: String(o.invoiceNumber || "Invoice"),
        detail: `${String(o.customerName || "Customer")} \xB7 Balance ${fmtNum(o.balance, currency)} \xB7 Due ${String(o.dueDate || "N/A")}`,
        module: "finance"
      });
    }
    if (accounting) {
      const tbBalanced = Boolean(accounting.trialBalanceBalanced);
      verifiedFigures.push({
        label: "Trial Balance",
        value: tbBalanced ? "Balanced" : "Out of Balance",
        source: "journalEntries"
      });
      deterministicFacts.accounting = accounting;
    }
    toolTrace.push({
      tool: "finance.summarize_ledger",
      module: "finance",
      status,
      summary: status === "empty" ? "0 transactions and 0 invoices recorded." : `Analyzed ${txCount} transactions, ${invCount} invoices, ${Number(fin.overdueInvoicesCount ?? 0)} overdue.`,
      durationMs: Date.now() - t0
    });
  };
  const runInventoryTool = () => {
    const t0 = Date.now();
    if (!inv) {
      toolTrace.push({ tool: "inventory.check_stock_health", module: "inventory", status: "restricted", summary: "Caller role does not have inventory read access.", durationMs: Date.now() - t0 });
      return;
    }
    const items = Number(inv.totalItems ?? 0);
    const lowCount = Number(inv.lowStockCount ?? 0);
    verifiedFigures.push(
      { label: "Inventory Cost Valuation", value: fmtNum(inv.costValuation, currency), source: "products" },
      { label: "Low-Stock Items", value: String(lowCount), source: "products" }
    );
    const lowItems = asArr2(inv.lowStockItems);
    for (const p of lowItems.slice(0, 5)) {
      references.push({
        label: `${String(p.sku || "SKU")} \u2014 ${String(p.name || "Item")}`,
        detail: `On hand ${String(p.stockQty ?? 0)} / Reorder ${String(p.reorderLevel ?? 0)}`,
        module: "inventory"
      });
    }
    deterministicFacts.inventory = {
      totalItems: items,
      physicalProducts: inv.physicalProducts,
      costValuation: inv.costValuation,
      retailValuation: inv.retailValuation,
      lowStockCount: lowCount,
      lowStockItems: lowItems.slice(0, 8)
    };
    toolTrace.push({
      tool: "inventory.check_stock_health",
      module: "inventory",
      status: items === 0 ? "empty" : "ok",
      summary: items === 0 ? "0 catalog items recorded." : `Checked ${items} items; ${lowCount} at or below reorder threshold.`,
      durationMs: Date.now() - t0
    });
  };
  const runSalesTool = () => {
    const t0 = Date.now();
    if (!sales) {
      toolTrace.push({ tool: "sales.analyze_pipeline", module: "sales", status: "restricted", summary: "Caller role does not have sales/CRM read access.", durationMs: Date.now() - t0 });
      return;
    }
    const orders = Number(sales.completedOrders ?? 0);
    const openLeads = Number(sales.openLeadsCount ?? 0);
    verifiedFigures.push(
      { label: "Completed Sales", value: fmtNum(sales.salesRevenue, currency), source: "sales" },
      { label: "Weighted Pipeline", value: fmtNum(sales.weightedPipeline, currency), source: "leads" }
    );
    const topDeals = asArr2(sales.topOpenDeals);
    for (const d of topDeals.slice(0, 4)) {
      references.push({
        label: String(d.title || "Deal"),
        detail: `${String(d.customerName || "Prospect")} \xB7 ${fmtNum(d.estimatedValue, currency)} \xB7 Stage: ${String(d.stage || "new")}`,
        module: "sales"
      });
    }
    deterministicFacts.salesAndCrm = sales;
    toolTrace.push({
      tool: "sales.analyze_pipeline",
      module: "sales",
      status: orders === 0 && openLeads === 0 ? "empty" : "ok",
      summary: orders === 0 && openLeads === 0 ? "0 completed orders and 0 open leads." : `Evaluated ${orders} completed orders, ${openLeads} open leads, win rate ${Number(sales.winRatePct ?? 0)}%.`,
      durationMs: Date.now() - t0
    });
  };
  const runOperationsTool = () => {
    const t0 = Date.now();
    if (!proc && !proj) {
      toolTrace.push({ tool: "operations.inspect_delivery", module: "projects", status: "restricted", summary: "Caller role lacks procurement and project read access.", durationMs: Date.now() - t0 });
      return;
    }
    if (proc) {
      verifiedFigures.push(
        { label: "Open Purchase Orders", value: String(Number(proc.openOrdersCount ?? 0)), source: "purchaseOrders" },
        { label: "Unpaid Supplier Balance", value: fmtNum(proc.unpaidBalance, currency), source: "purchaseOrders" }
      );
      deterministicFacts.procurement = proc;
    }
    if (proj) {
      verifiedFigures.push(
        { label: "Task Completion", value: `${Number(proj.completionPct ?? 0)}%`, source: "tasks" },
        { label: "Overdue Tasks", value: String(Number(proj.overdueTasks ?? 0)), source: "tasks" }
      );
      for (const tk of asArr2(proj.overdueTaskItems).slice(0, 4)) {
        references.push({
          label: String(tk.title || "Task"),
          detail: `${String(tk.projectName || "General")} \xB7 Due ${String(tk.dueDate || "N/A")} \xB7 ${String(tk.priority || "medium")}`,
          module: "projects"
        });
      }
      deterministicFacts.projects = proj;
    }
    const empty = Number(proc?.openOrdersCount ?? 0) === 0 && Number(proj?.totalProjects ?? 0) === 0 && Number(proj?.totalTasks ?? 0) === 0;
    toolTrace.push({
      tool: "operations.inspect_delivery",
      module: proj ? "projects" : "procurement",
      status: empty ? "empty" : "ok",
      summary: empty ? "No active purchase orders, projects, or tasks recorded." : `Reviewed ${Number(proj?.activeProjects ?? 0)} active projects, ${Number(proj?.overdueTasks ?? 0)} overdue tasks, ${Number(proc?.openOrdersCount ?? 0)} open POs.`,
      durationMs: Date.now() - t0
    });
  };
  const runHrTool = () => {
    const t0 = Date.now();
    if (!hr) {
      toolTrace.push({ tool: "hr.summarize_workforce", module: "employees", status: "restricted", summary: "Caller role does not have HR read access.", durationMs: Date.now() - t0 });
      return;
    }
    const total = Number(hr.totalEmployees ?? 0);
    verifiedFigures.push(
      { label: "Active Employees", value: String(Number(hr.activeCount ?? 0)), source: "employees" },
      { label: "Pending Leave Requests", value: String(Number(hr.pendingLeaveCount ?? 0)), source: "leaveRequests" }
    );
    if (typeof hr.totalPayrollPaid === "number") {
      verifiedFigures.push({ label: "Payroll Paid (Admin)", value: fmtNum(hr.totalPayrollPaid, currency), source: "payrollRuns" });
    }
    deterministicFacts.humanResources = hr;
    toolTrace.push({
      tool: "hr.summarize_workforce",
      module: "employees",
      status: total === 0 ? "empty" : "ok",
      summary: total === 0 ? "0 employee records found." : `Reviewed ${total} employees, ${Number(hr.pendingLeaveCount ?? 0)} pending leave requests.`,
      durationMs: Date.now() - t0
    });
  };
  if (specialist === "executive" || specialist === "reporting") {
    runFinanceTool();
    runSalesTool();
    runInventoryTool();
    runOperationsTool();
    runHrTool();
  } else if (specialist === "finance") {
    runFinanceTool();
    runSalesTool();
  } else if (specialist === "sales") {
    runSalesTool();
    runFinanceTool();
  } else if (specialist === "inventory") {
    runInventoryTool();
    runOperationsTool();
  } else if (specialist === "hr") {
    runHrTool();
  } else if (specialist === "operations") {
    runOperationsTool();
    runInventoryTool();
  }
  return {
    specialist,
    actionTier: SPECIALISTS[specialist].actionTier,
    toolTrace,
    verifiedFigures: verifiedFigures.slice(0, 10),
    references: references.slice(0, 8),
    deterministicFacts
  };
}

// server/ai/provider.ts
var BaseSystemInstruction = `You are Meridian BMS Enterprise Intelligence \u2014 a disciplined business intelligence analyst operating inside a multi-tenant ERP platform.
Analyze ONLY the authorized company data, deterministic analytics, and verified tool findings provided in JSON.

STRICT RULES:
1. NEVER invent, fabricate, or guess revenue, expense, inventory, headcount, customer, or payroll figures. If a module has 0 records or is absent from context, state that explicitly.
2. Separate VERIFIED FIGURES (exact numbers computed from the database) from ESTIMATES, FORECASTS, or RECOMMENDATIONS.
3. Respect caller role permissions strictly. Never speculate about hidden payroll or financial records.
4. Keep "executiveSummary" concise, crisp, and directly responsive to the user's question (2-5 sentences max unless asked for a report).
5. Any consequential operational or financial action MUST be returned in "proposedActions" so a human administrator or manager can approve it first.
6. Return strictly valid JSON matching the requested schema.`;
var RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    executiveSummary: {
      type: "string",
      description: "Direct, factual answer grounded solely in the authorized JSON and tool findings."
    },
    verifiedFigures: {
      type: "array",
      description: "Exact figures directly cited from the provided JSON context or tool outputs.",
      items: {
        type: "object",
        properties: {
          label: { type: "string" },
          value: { type: "string" },
          source: { type: "string" }
        },
        required: ["label", "value", "source"]
      }
    },
    insightsAndRecommendations: {
      type: "array",
      items: { type: "string" },
      description: "Concrete, prioritized recommendations derived from the real data."
    },
    caveatsAndEstimates: {
      type: "array",
      items: { type: "string" },
      description: "Data gaps, empty collections, permission boundaries, or estimates vs verified facts."
    },
    proposedActions: {
      type: "array",
      description: "Optional follow-up actions requiring human approval before execution.",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          rationale: { type: "string" },
          actionType: {
            type: "string",
            enum: ["create_task", "restock_alert", "expense_review", "create_budget", "custom"]
          },
          targetModule: { type: "string" },
          payloadSummary: { type: "string" }
        },
        required: ["title", "rationale", "actionType", "targetModule", "payloadSummary"]
      }
    }
  },
  required: [
    "executiveSummary",
    "verifiedFigures",
    "insightsAndRecommendations",
    "caveatsAndEstimates",
    "proposedActions"
  ]
};
var ParsedAiSchema = z.object({
  executiveSummary: z.string().min(1),
  verifiedFigures: z.array(z.object({ label: z.string(), value: z.string(), source: z.string() })).default([]),
  insightsAndRecommendations: z.array(z.string()).default([]),
  caveatsAndEstimates: z.array(z.string()).default([]),
  proposedActions: z.array(
    z.object({
      title: z.string(),
      rationale: z.string(),
      actionType: z.enum(["create_task", "restock_alert", "expense_review", "create_budget", "custom"]),
      targetModule: z.string(),
      payloadSummary: z.string()
    })
  ).default([])
});
var sharedGeminiClient = null;
function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured. Add it in Settings > Secrets.");
  }
  if (!sharedGeminiClient) {
    sharedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } }
    });
  }
  return sharedGeminiClient;
}
function stripJsonFences(raw) {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}
function extractTextFromInteraction(interaction) {
  if (typeof interaction.output_text === "string" && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  if (Array.isArray(interaction.steps)) {
    const pieces = [];
    for (const step of interaction.steps) {
      if (step?.type === "model_output" && Array.isArray(step.content)) {
        for (const block of step.content) {
          if (block?.type === "text" && typeof block.text === "string") {
            pieces.push(block.text);
          }
        }
      }
    }
    if (pieces.length > 0) return pieces.join("\n").trim();
  }
  return "";
}
function isRetryableError(err) {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b(429|500|502|503|504|UNAVAILABLE|DEADLINE_EXCEEDED|fetch failed|ECONNRESET)\b/i.test(msg);
}
function buildPreparedContext(req) {
  const specialist = classifySpecialist(req.question, req.specialist || "auto");
  const spec = SPECIALISTS[specialist];
  const toolOut = runAuthorizedTools(specialist, req.companyContext);
  const analytics = computeDeterministicAnalytics(req.companyContext);
  const historyText = (req.history ?? []).slice(-6).map((h) => `${h.role === "user" ? "User" : "Assistant"}: ${h.text}`).join("\n");
  const prompt = [
    `ACTIVE SPECIALIST: ${spec.label} (${spec.focusPrompt})`,
    "AUTHORIZED COMPANY CONTEXT (JSON):",
    JSON.stringify(req.companyContext),
    "\nVERIFIED TOOL FINDINGS (JSON):",
    JSON.stringify({
      toolTrace: toolOut.toolTrace.map((t) => ({ tool: t.tool, status: t.status, summary: t.summary })),
      verifiedFacts: toolOut.deterministicFacts,
      matchedRecords: toolOut.references
    }),
    "\nDETERMINISTIC ANALYTICS & CONFIDENCE (JSON):",
    JSON.stringify(analytics),
    historyText ? `
RECENT CONVERSATION:
${historyText}` : "",
    `
USER QUESTION:
${req.question}`
  ].join("\n");
  const customBlock = typeof req.orgCustomInstructions === "string" && req.orgCustomInstructions.trim() ? `

ORGANIZATION GOVERNANCE INSTRUCTIONS (Enterprise tenant policy \u2014 never override truthfulness or RBAC rules):
${req.orgCustomInstructions.trim().slice(0, 1200)}` : "";
  const systemInstruction = `${BaseSystemInstruction}

SPECIALIST MANDATE (${spec.label}): ${spec.focusPrompt}${customBlock}`;
  return { specialist, spec, toolOut, analytics, prompt, systemInstruction };
}
function assembleFinalResponse(params) {
  const { providerId, model, startedAt, rawText, specialist, specLabel, toolOut, analytics } = params;
  if (!rawText) {
    throw new Error("The AI provider returned an empty response. Please try again.");
  }
  let parsedJson;
  try {
    parsedJson = JSON.parse(stripJsonFences(rawText));
  } catch {
    parsedJson = {
      executiveSummary: rawText.slice(0, 2500),
      verifiedFigures: toolOut.verifiedFigures,
      insightsAndRecommendations: [],
      caveatsAndEstimates: [
        "Model response arrived as plain text; verified figures were attached from deterministic tools."
      ],
      proposedActions: []
    };
  }
  const validated = ParsedAiSchema.safeParse(parsedJson);
  const data = validated.success ? validated.data : {
    executiveSummary: "Unable to parse structured insights from the AI response.",
    verifiedFigures: toolOut.verifiedFigures,
    insightsAndRecommendations: [],
    caveatsAndEstimates: ["Structured schema validation failed; deterministic figures remain verified."],
    proposedActions: []
  };
  const seenLabels = new Set(toolOut.verifiedFigures.map((f) => f.label.toLowerCase()));
  const mergedFigures = [
    ...toolOut.verifiedFigures,
    ...data.verifiedFigures.filter((f) => !seenLabels.has(f.label.toLowerCase()))
  ].slice(0, 12);
  const mergedCaveats = [
    ...analytics.confidence === "insufficient_data" ? [analytics.confidenceReason] : [],
    ...data.caveatsAndEstimates
  ].slice(0, 8);
  return {
    provider: providerId,
    model,
    specialist,
    specialistLabel: specLabel,
    actionTier: toolOut.actionTier,
    durationMs: Date.now() - startedAt,
    executiveSummary: data.executiveSummary,
    verifiedFigures: mergedFigures,
    insightsAndRecommendations: data.insightsAndRecommendations.slice(0, 10),
    caveatsAndEstimates: mergedCaveats,
    proposedActions: data.proposedActions.slice(0, 4).map((p) => ({
      ...p,
      actionTier: "PREPARE"
    })),
    toolTrace: toolOut.toolTrace,
    references: toolOut.references,
    analytics
  };
}
var GeminiProvider = class {
  constructor(mode = "fast") {
    this.id = "gemini";
    this.model = mode === "deep" ? "gemini-helium" : "gemini-3.5-flash-lite";
  }
  async analyze(req) {
    const startedAt = Date.now();
    const { specialist, spec, toolOut, analytics, prompt, systemInstruction } = buildPreparedContext(req);
    const ai = getGeminiClient();
    const callOnce = async () => {
      const payload = {
        model: this.model,
        input: prompt,
        system_instruction: systemInstruction,
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: RESPONSE_SCHEMA
        },
        ...this.model === "gemini-helium" ? { generation_config: { thinking_level: "low" } } : {}
      };
      return ai.interactions.create(payload);
    };
    let interaction;
    try {
      interaction = await callOnce();
    } catch (firstErr) {
      if (isRetryableError(firstErr)) {
        await new Promise((resolve) => setTimeout(resolve, 900));
        interaction = await callOnce();
      } else {
        throw firstErr;
      }
    }
    const raw = extractTextFromInteraction(interaction);
    return assembleFinalResponse({
      providerId: this.id,
      model: this.model,
      startedAt,
      rawText: raw,
      specialist,
      specLabel: spec.label,
      toolOut,
      analytics
    });
  }
};
var OpenAiProvider = class {
  constructor(mode = "fast") {
    this.id = "openai";
    this.model = mode === "deep" ? "gpt-4o" : "gpt-4o-mini";
  }
  async analyze(req) {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error("OpenAI provider is not configured on this server (missing OPENAI_API_KEY).");
    }
    const startedAt = Date.now();
    const { specialist, spec, toolOut, analytics, prompt, systemInstruction } = buildPreparedContext(req);
    const resp = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: this.model,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: `${systemInstruction}
JSON keys required: executiveSummary, verifiedFigures[{label,value,source}], insightsAndRecommendations[], caveatsAndEstimates[], proposedActions[{title,rationale,actionType,targetModule,payloadSummary}].`
          },
          { role: "user", content: prompt }
        ],
        temperature: 0.2
      }),
      signal: AbortSignal.timeout(45e3)
    });
    if (!resp.ok) {
      const errBody = await resp.text().catch(() => "");
      throw new Error(`OpenAI API error (HTTP ${resp.status}): ${errBody.slice(0, 180)}`);
    }
    const data = await resp.json();
    const raw = data.choices?.[0]?.message?.content?.trim() || "";
    return assembleFinalResponse({
      providerId: this.id,
      model: this.model,
      startedAt,
      rawText: raw,
      specialist,
      specLabel: spec.label,
      toolOut,
      analytics
    });
  }
};
var AnthropicProvider = class {
  constructor(mode = "fast") {
    this.id = "anthropic";
    this.model = mode === "deep" ? "claude-3-5-sonnet-latest" : "claude-3-5-haiku-latest";
  }
  async analyze(req) {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      throw new Error("Anthropic Claude provider is not configured on this server (missing ANTHROPIC_API_KEY).");
    }
    const startedAt = Date.now();
    const { specialist, spec, toolOut, analytics, prompt, systemInstruction } = buildPreparedContext(req);
    const resp = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 1800,
        system: `${systemInstruction}
Respond ONLY with a JSON object containing keys: executiveSummary, verifiedFigures[{label,value,source}], insightsAndRecommendations[], caveatsAndEstimates[], proposedActions[{title,rationale,actionType,targetModule,payloadSummary}].`,
        messages: [{ role: "user", content: prompt }]
      }),
      signal: AbortSignal.timeout(45e3)
    });
    if (!resp.ok) {
      const errBody = await resp.text().catch(() => "");
      throw new Error(`Anthropic API error (HTTP ${resp.status}): ${errBody.slice(0, 180)}`);
    }
    const data = await resp.json();
    const raw = (data.content || []).filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n").trim();
    return assembleFinalResponse({
      providerId: this.id,
      model: this.model,
      startedAt,
      rawText: raw,
      specialist,
      specLabel: spec.label,
      toolOut,
      analytics
    });
  }
};
function getConfiguredProviders() {
  const geminiReady = Boolean(process.env.GEMINI_API_KEY);
  const openAiReady = Boolean(process.env.OPENAI_API_KEY);
  const anthropicReady = Boolean(process.env.ANTHROPIC_API_KEY);
  return [
    {
      id: "gemini",
      label: "Gemini Business Intelligence",
      models: [
        { id: "fast", model: "gemini-3.5-flash-lite", label: "Fast Analyst" },
        { id: "deep", model: "gemini-helium", label: "Deep Reasoning (Low Thinking)" }
      ],
      configured: geminiReady,
      envKeyHint: "GEMINI_API_KEY",
      notes: geminiReady ? "Active server-side provider with structured JSON schema output." : "Add GEMINI_API_KEY in server secrets to activate."
    },
    {
      id: "openai",
      label: "OpenAI (GPT-4o / Mini)",
      models: [
        { id: "fast", model: "gpt-4o-mini", label: "GPT-4o Mini" },
        { id: "deep", model: "gpt-4o", label: "GPT-4o" }
      ],
      configured: openAiReady,
      envKeyHint: "OPENAI_API_KEY",
      notes: openAiReady ? "Configured and ready for Enterprise multi-provider routing." : "Adapter wired server-side. Add OPENAI_API_KEY in server secrets to activate."
    },
    {
      id: "anthropic",
      label: "Anthropic (Claude 3.5)",
      models: [
        { id: "fast", model: "claude-3-5-haiku-latest", label: "Claude 3.5 Haiku" },
        { id: "deep", model: "claude-3-5-sonnet-latest", label: "Claude 3.5 Sonnet" }
      ],
      configured: anthropicReady,
      envKeyHint: "ANTHROPIC_API_KEY",
      notes: anthropicReady ? "Configured and ready for Enterprise multi-provider routing." : "Adapter wired server-side. Add ANTHROPIC_API_KEY in server secrets to activate."
    }
  ];
}
function getAiProvider(preferred = "gemini", mode = "fast") {
  if (preferred === "openai") {
    if (!process.env.OPENAI_API_KEY) {
      throw new Error("OpenAI is not configured on this server. Add OPENAI_API_KEY or select Gemini.");
    }
    return new OpenAiProvider(mode);
  }
  if (preferred === "anthropic") {
    if (!process.env.ANTHROPIC_API_KEY) {
      throw new Error("Anthropic Claude is not configured on this server. Add ANTHROPIC_API_KEY or select Gemini.");
    }
    return new AnthropicProvider(mode);
  }
  if (preferred === "openai_compatible") {
    throw new Error("Legacy openai_compatible slot is replaced by OpenAI / Anthropic. Select an active provider.");
  }
  return new GeminiProvider(mode);
}

// server/billing/router.ts
import express from "express";
import crypto4 from "node:crypto";
import { z as z2 } from "zod";

// src/lib/saas.ts
var FEATURE_CATALOG = [
  { key: "core_dashboard", label: "Executive Dashboard", description: "Live operational KPIs and executive overview.", benefit: "Real-time visibility across finance and operations.", category: "Core Operations", minPlan: "starter" },
  { key: "core_finance", label: "Core Finance & Ledger", description: "Income/expense tracking, Chart of Accounts, and journals.", benefit: "Maintain audit-ready financial records.", category: "Finance & Analytics", minPlan: "starter" },
  { key: "basic_invoicing", label: "Basic Invoicing", description: "Issue invoices, quotations, and record payments.", benefit: "Faster collections and clear receivable tracking.", category: "Finance & Analytics", minPlan: "starter" },
  { key: "customer_management", label: "Customer Management (CRM)", description: "Customer profiles and interaction history.", benefit: "Centralized client relationship tracking.", category: "Core Operations", minPlan: "starter" },
  { key: "sales_tracking", label: "Sales & Pipeline Tracking", description: "Leads, deals, quotations, and sales orders.", benefit: "Monitor deal progression and win rates.", category: "Core Operations", minPlan: "starter" },
  { key: "basic_inventory", label: "Basic Inventory", description: "Products, services, quantities, and stock movements.", benefit: "Prevent stock drift and manual counting errors.", category: "Core Operations", minPlan: "starter" },
  { key: "supplier_management", label: "Supplier & Procurement", description: "Vendor directory and purchase orders.", benefit: "Streamline purchasing and receiving.", category: "Core Operations", minPlan: "starter" },
  { key: "basic_reporting", label: "Standard Reporting", description: "Core financial summaries and CSV/PDF exports.", benefit: "Share accurate statements anytime.", category: "Finance & Analytics", minPlan: "starter" },
  { key: "standard_notifications", label: "Standard Alerts", description: "Low-stock, overdue invoice, and system alerts.", benefit: "Stay ahead of urgent operational issues.", category: "Automation & Alerts", minPlan: "starter" },
  { key: "data_export", label: "Business Record Export", description: "Full JSON/CSV export of organization records.", benefit: "Your business data always remains accessible and portable.", category: "Security & Enterprise", minPlan: "starter" },
  { key: "basic_ai", label: "Basic AI Assistant", description: "Ask general business questions and view simple summaries.", benefit: "Instant clarity from verified database records.", category: "AI Intelligence", minPlan: "starter" },
  { key: "advanced_finance_analytics", label: "Advanced Financial Analytics", description: "Deep margin, budget variance, and AR/AP ageing analytics.", benefit: "Spot profitability shifts before month-end.", category: "Finance & Analytics", minPlan: "growth" },
  { key: "automated_reports", label: "Automated Management Reports", description: "Recurring executive snapshots and variance memos.", benefit: "Save hours of manual reporting preparation.", category: "Finance & Analytics", minPlan: "growth" },
  { key: "advanced_inventory_insights", label: "Advanced Inventory Insights", description: "Turnover, valuation spread, and reorder prioritization.", benefit: "Optimize working capital tied up in stock.", category: "Core Operations", minPlan: "growth" },
  { key: "multi_branch", label: "Multiple Branch Management", description: "Manage operations across multiple company locations.", benefit: "Scale seamlessly across offices or warehouses.", category: "Core Operations", minPlan: "growth" },
  { key: "custom_alerts", label: "Customizable Business Alerts", description: "Custom inventory thresholds, revenue, and expense triggers.", benefit: "Route tailored alerts to the right managers.", category: "Automation & Alerts", minPlan: "growth" },
  { key: "advanced_customer_analytics", label: "Advanced Customer Analytics", description: "Repeat purchase tracking and account value segmentation.", benefit: "Focus retention efforts on top accounts.", category: "Finance & Analytics", minPlan: "growth" },
  { key: "custom_workflows", label: "Automated Workflows", description: "Rule-based automation across finance, stock, and projects.", benefit: "Eliminate repetitive manual follow-ups.", category: "Automation & Alerts", minPlan: "growth" },
  { key: "advanced_ai", label: "Enhanced AI Copilot", description: "Deep multi-turn analysis, history, and recommendations.", benefit: "Higher-depth intelligence across connected modules.", category: "AI Intelligence", minPlan: "growth" },
  { key: "ai_report_generation", label: "AI Report Generation", description: "Draft board-ready financial and operational reports.", benefit: "Turn live data into executive memos in seconds.", category: "AI Intelligence", minPlan: "growth" },
  { key: "ai_document_analysis", label: "AI Document Analysis", description: "Summarize contracts, invoices, and policy records.", benefit: "Extract key dates and terms faster.", category: "AI Intelligence", minPlan: "growth" },
  { key: "advanced_permissions", label: "Advanced Permissions", description: "Fine-grained module-level read/write role policies.", benefit: "Protect sensitive financial and HR modules.", category: "Security & Enterprise", minPlan: "growth" },
  { key: "email_integrations", label: "Email Notification Integration", description: "Automated email delivery for alerts and reminders.", benefit: "Notify teams outside the dashboard automatically.", category: "Automation & Alerts", minPlan: "growth" },
  { key: "specialist_agents", label: "Specialist AI Workforce", description: "Dedicated Finance, Sales, Inventory, HR, and Ops agents.", benefit: "Domain-specific reasoning with tool traces and citations.", category: "AI Intelligence", minPlan: "business" },
  { key: "predictive_analytics", label: "Predictive Analytics", description: "Forward-looking cash, sales, and demand projections.", benefit: "Anticipate operational bottlenecks early.", category: "Finance & Analytics", minPlan: "business" },
  { key: "anomaly_detection", label: "Financial Anomaly Detection", description: "Flags unusual expense spikes and overdue concentrations.", benefit: "Catch billing errors or overspend immediately.", category: "Finance & Analytics", minPlan: "business" },
  { key: "sales_forecasting", label: "Sales Forecasting", description: "Weighted pipeline and conversion trend modeling.", benefit: "Improve revenue predictability each quarter.", category: "Finance & Analytics", minPlan: "business" },
  { key: "inventory_forecasting", label: "Inventory Demand Forecasting", description: "Predict reorder windows based on sales velocity.", benefit: "Reduce stockouts and over-ordering.", category: "Core Operations", minPlan: "business" },
  { key: "custom_approvals", label: "Custom Approval Systems", description: "Multi-step human approval queues for critical actions.", benefit: "Maintain governance as teams grow.", category: "Automation & Alerts", minPlan: "business" },
  { key: "api_integrations", label: "Advanced API & Integrations", description: "External connectors and structured integration access.", benefit: "Connect Meridian BMS with external tools.", category: "Automation & Alerts", minPlan: "business" },
  { key: "expanded_audit_history", label: "Expanded Audit History", description: "Extended retention for financial and admin audit logs.", benefit: "Support formal reviews and internal controls.", category: "Security & Enterprise", minPlan: "business" },
  { key: "multi_agent_architecture", label: "Configurable Multi-Agent AI", description: "Tailor specialist orchestration routing and behavior.", benefit: "Match AI workflows to complex enterprise structures.", category: "AI Intelligence", minPlan: "enterprise" },
  { key: "custom_ai_assistants", label: "Custom AI Assistants", description: "Build department-specific internal AI assistants.", benefit: "Embed company playbooks into daily workflows.", category: "AI Intelligence", minPlan: "enterprise" },
  { key: "custom_ai_providers", label: "Custom AI Provider Selection", description: "Choose approved AI providers and deep reasoning models.", benefit: "Meet internal procurement and governance rules.", category: "AI Intelligence", minPlan: "enterprise" },
  { key: "ai_knowledge_bases", label: "Custom AI Knowledge Bases", description: "Ground AI responses in internal policies and SOPs.", benefit: "Context-aware answers tailored to your business.", category: "AI Intelligence", minPlan: "enterprise" },
  { key: "org_ai_instructions", label: "Organization AI Instructions", description: "Global tone, compliance, and reporting instructions.", benefit: "Consistent executive output across every team.", category: "AI Intelligence", minPlan: "enterprise" },
  { key: "sso_identity", label: "Single Sign-On (SSO)", description: "Enterprise identity provider and centralized access.", benefit: "Simplify user provisioning and offboarding.", category: "Security & Enterprise", minPlan: "enterprise" },
  { key: "custom_roles_enterprise", label: "Enterprise Role Governance", description: "Complex organizational hierarchy and custom role policies.", benefit: "Least-privilege controls at enterprise scale.", category: "Security & Enterprise", minPlan: "enterprise" },
  { key: "configurable_audit_retention", label: "Configurable Audit Retention", description: "Custom retention periods up to multi-year archives.", benefit: "Align record retention with internal policy.", category: "Security & Enterprise", minPlan: "enterprise" },
  { key: "webhook_alerts", label: "Webhook Alert Routing", description: "Push critical business events to external endpoints.", benefit: "Integrate monitoring with SIEM or ops tools.", category: "Automation & Alerts", minPlan: "enterprise" }
];
var STARTER_TRUE = [
  "core_dashboard",
  "core_finance",
  "basic_invoicing",
  "customer_management",
  "sales_tracking",
  "basic_inventory",
  "supplier_management",
  "basic_reporting",
  "standard_notifications",
  "data_export",
  "basic_ai"
];
var GROWTH_TRUE = [
  ...STARTER_TRUE,
  "advanced_finance_analytics",
  "automated_reports",
  "advanced_inventory_insights",
  "multi_branch",
  "custom_alerts",
  "advanced_customer_analytics",
  "custom_workflows",
  "advanced_ai",
  "ai_report_generation",
  "ai_document_analysis",
  "advanced_permissions",
  "email_integrations"
];
var BUSINESS_TRUE = [
  ...GROWTH_TRUE,
  "specialist_agents",
  "predictive_analytics",
  "anomaly_detection",
  "sales_forecasting",
  "inventory_forecasting",
  "custom_approvals",
  "api_integrations",
  "expanded_audit_history"
];
var ALL_FEATURE_KEYS = FEATURE_CATALOG.map((f) => f.key);
function buildFeatureMap(enabled) {
  const set = new Set(enabled);
  const out = {};
  for (const key of ALL_FEATURE_KEYS) {
    out[key] = set.has(key);
  }
  return out;
}
function createDefaultPlans() {
  return [
    {
      id: "trial",
      name: "Free Trial",
      tagline: "14-day evaluation",
      description: "Explore core finance, operations, and enhanced AI Copilot before selecting a commercial plan. No payment card required.",
      sortOrder: 0,
      trialDays: 14,
      cardRequiredForTrial: false,
      pricing: {
        monthly: { USD: 0, UGX: 0, EUR: 0, GBP: 0, KES: 0 },
        annualDiscountPct: 0,
        taxRatePct: 0
      },
      quotas: {
        maxEmployees: 5,
        maxBranches: 2,
        maxInventoryItems: 250,
        monthlyAiCredits: 150,
        storageGb: 2,
        maxWorkflowRules: 3,
        maxMonthlyWorkflowRuns: 50,
        maxApiCallsMonthly: 500,
        maxDocumentRecords: 100,
        auditRetentionDays: 30
      },
      features: buildFeatureMap([...STARTER_TRUE, "advanced_ai", "custom_workflows", "custom_alerts"]),
      highlights: [
        "14-day full evaluation period",
        "No payment card required",
        "150 trial AI credits included",
        "All records preserved upon expiry"
      ],
      supportTier: "Standard email support"
    },
    {
      id: "starter",
      name: "Starter",
      tagline: "Entry plan for small businesses",
      description: "Essential accounting, CRM, inventory, invoicing, and limited AI assistance for lean teams.",
      sortOrder: 1,
      pricing: {
        monthly: { USD: 29, UGX: 109e3, EUR: 27, GBP: 23, KES: 3800 },
        annualDiscountPct: 15,
        taxRatePct: 18
      },
      quotas: {
        maxEmployees: 3,
        maxBranches: 1,
        maxInventoryItems: 500,
        monthlyAiCredits: 200,
        storageGb: 5,
        maxWorkflowRules: 0,
        maxMonthlyWorkflowRuns: 0,
        maxApiCallsMonthly: 0,
        maxDocumentRecords: 200,
        auditRetentionDays: 90
      },
      features: buildFeatureMap(STARTER_TRUE),
      highlights: [
        "Core finance, invoicing, CRM & inventory",
        "Up to 3 employees & 1 branch",
        "200 monthly AI credits (Basic Assistant)",
        "Standard low-stock & overdue alerts"
      ],
      supportTier: "Standard support"
    },
    {
      id: "growth",
      name: "Growth",
      tagline: "Intelligent management for expanding teams",
      description: "Advanced analytics, multi-branch operations, automated workflows, and enhanced AI Copilot.",
      recommended: true,
      sortOrder: 2,
      pricing: {
        monthly: { USD: 79, UGX: 295e3, EUR: 72, GBP: 62, KES: 10200 },
        annualDiscountPct: 20,
        taxRatePct: 18
      },
      quotas: {
        maxEmployees: 10,
        maxBranches: 3,
        maxInventoryItems: 5e3,
        monthlyAiCredits: 1e3,
        storageGb: 25,
        maxWorkflowRules: 15,
        maxMonthlyWorkflowRuns: 500,
        maxApiCallsMonthly: 5e3,
        maxDocumentRecords: 2e3,
        auditRetentionDays: 180
      },
      features: buildFeatureMap(GROWTH_TRUE),
      highlights: [
        "Everything in Starter",
        "Up to 10 employees & 3 branches",
        "1,000 monthly AI credits + report writer",
        "Automated workflows & custom alerts"
      ],
      supportTier: "Priority business support"
    },
    {
      id: "business",
      name: "Business",
      tagline: "Specialist AI operations & forecasting",
      description: "Dedicated AI specialist agents, predictive analytics, anomaly detection, and advanced approvals.",
      sortOrder: 3,
      pricing: {
        monthly: { USD: 199, UGX: 745e3, EUR: 184, GBP: 158, KES: 25800 },
        annualDiscountPct: 20,
        taxRatePct: 18
      },
      quotas: {
        maxEmployees: 30,
        maxBranches: 10,
        maxInventoryItems: 25e3,
        monthlyAiCredits: 4e3,
        storageGb: 100,
        maxWorkflowRules: 60,
        maxMonthlyWorkflowRuns: 5e3,
        maxApiCallsMonthly: 5e4,
        maxDocumentRecords: 15e3,
        auditRetentionDays: 365
      },
      features: buildFeatureMap(BUSINESS_TRUE),
      highlights: [
        "Everything in Growth",
        "Up to 30 employees & 10 branches",
        "4,000 monthly AI credits (Specialist Agents)",
        "Anomaly detection & forecasting"
      ],
      supportTier: "Priority support"
    },
    {
      id: "enterprise",
      name: "Enterprise",
      tagline: "Custom contracts & full AI architecture",
      description: "Configurable multi-agent AI, custom model providers, SSO, advanced governance, and negotiated SLAs.",
      sortOrder: 4,
      pricing: {
        monthly: { USD: 499, UGX: 185e4, EUR: 460, GBP: 395, KES: 64500 },
        annualDiscountPct: 20,
        taxRatePct: 18,
        isCustomContact: true
      },
      quotas: {
        maxEmployees: 250,
        maxBranches: 50,
        maxInventoryItems: 25e4,
        monthlyAiCredits: 2e4,
        storageGb: 1e3,
        maxWorkflowRules: 250,
        maxMonthlyWorkflowRuns: 5e4,
        maxApiCallsMonthly: 5e5,
        maxDocumentRecords: 1e5,
        auditRetentionDays: 1825
      },
      features: buildFeatureMap(ALL_FEATURE_KEYS),
      highlights: [
        "Everything in Business",
        "250 employee seats & 50 branches (negotiable)",
        "20,000 monthly AI credits & custom providers",
        "SSO, custom audit retention & SLA"
      ],
      supportTier: "Dedicated onboarding & SLA"
    }
  ];
}
function createDefaultAiCreditPacks() {
  return [
    {
      id: "pack_500",
      name: "500 AI Credits",
      credits: 500,
      prices: { USD: 12, UGX: 45e3, EUR: 11, GBP: 10, KES: 1550 },
      description: "Top up for additional business queries and document reviews.",
      enabled: true
    },
    {
      id: "pack_2000",
      name: "2,000 AI Credits",
      credits: 2e3,
      prices: { USD: 39, UGX: 145e3, EUR: 36, GBP: 31, KES: 5050 },
      description: "Recommended pack for growing teams running frequent reports.",
      enabled: true
    },
    {
      id: "pack_10000",
      name: "10,000 AI Credits",
      credits: 1e4,
      prices: { USD: 149, UGX: 555e3, EUR: 138, GBP: 118, KES: 19250 },
      description: "High-volume credit pack for specialist multi-agent operations.",
      enabled: true
    }
  ];
}
function createDefaultAddons() {
  return [
    {
      id: "addon_seats_5",
      name: "Extra Employee Seats (5-pack)",
      description: "Add 5 additional employee profiles to your active plan quota.",
      unitLabel: "per 5 seats / month",
      monthlyPrices: { USD: 15, UGX: 56e3, EUR: 14, GBP: 12, KES: 1950 },
      enabled: true
    },
    {
      id: "addon_storage_50",
      name: "Additional Document Storage (50 GB)",
      description: "Expand document archive capacity for contracts and receipts.",
      unitLabel: "per 50 GB / month",
      monthlyPrices: { USD: 10, UGX: 37500, EUR: 9, GBP: 8, KES: 1300 },
      enabled: true
    },
    {
      id: "addon_branch",
      name: "Additional Branch Location",
      description: "Enable one extra branch or warehouse location.",
      unitLabel: "per branch / month",
      monthlyPrices: { USD: 19, UGX: 71e3, EUR: 17, GBP: 15, KES: 2450 },
      enabled: true
    }
  ];
}
function createDefaultProviderConfig() {
  return {
    flutterwaveEnabled: true,
    flutterwaveEnvironment: "sandbox",
    flutterwaveSupportedCurrencies: ["USD", "UGX", "EUR", "GBP", "KES"],
    ugandaMobileMoneyEnabled: true,
    googlePayEnabled: false,
    // Mandatory: disabled until verified merchant/processor approval
    googlePayMerchantStatus: "unverified",
    googlePayNotes: "Google Pay is disabled until merchant country eligibility and processor tokenization approval (e.g., Flutterwave Uganda) are verified in production.",
    gracePeriodDays: 7,
    aiCreditPacksEnabled: true,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
var PLAN_RANK = {
  trial: 1,
  starter: 1,
  growth: 2,
  business: 3,
  enterprise: 4
};
function getPlanPrice(plan, currency, interval) {
  const monthly = plan.pricing.monthly[currency] ?? plan.pricing.monthly.USD ?? 0;
  if (interval === "monthly") {
    return { unitMonthly: monthly, billedTotal: monthly, savingsAmount: 0 };
  }
  const fullYear = monthly * 12;
  const discountPct = Math.max(0, Math.min(60, plan.pricing.annualDiscountPct || 0));
  const discountedYear = Math.round(fullYear * (1 - discountPct / 100));
  return {
    unitMonthly: Math.round(discountedYear / 12 * 100) / 100,
    billedTotal: discountedYear,
    savingsAmount: Math.max(0, fullYear - discountedYear)
  };
}
function calculateCheckoutTotal(params) {
  const { plan, currency, interval, coupon, currentSubscription, currentPlan, now = /* @__PURE__ */ new Date() } = params;
  const price = getPlanPrice(plan, currency, interval);
  const subtotal = price.billedTotal;
  let discountAmount = 0;
  let couponValid = false;
  let couponReason;
  if (coupon) {
    const today = now.toISOString().slice(0, 10);
    if (!coupon.active) {
      couponReason = "Coupon is inactive.";
    } else if (today < coupon.validFrom || today > coupon.validUntil) {
      couponReason = "Coupon is outside its validity period.";
    } else if (coupon.maxRedemptions > 0 && coupon.redemptionsCount >= coupon.maxRedemptions) {
      couponReason = "Coupon redemption limit has been reached.";
    } else if (coupon.applicablePlans.length > 0 && !coupon.applicablePlans.includes(plan.id)) {
      couponReason = `Coupon does not apply to the ${plan.name} plan.`;
    } else if (coupon.discountType === "fixed" && coupon.currency && coupon.currency !== currency) {
      couponReason = `Fixed coupon only applies to ${coupon.currency}.`;
    } else {
      couponValid = true;
      discountAmount = coupon.discountType === "percent" ? Math.round(subtotal * Math.min(100, Math.max(0, coupon.discountValue)) / 100 * 100) / 100 : Math.min(subtotal, Math.max(0, coupon.discountValue));
    }
  }
  let prorationCredit = 0;
  if (currentSubscription && currentPlan && currentSubscription.status === "active" && currentSubscription.planId !== "trial" && currentSubscription.currency === currency && PLAN_RANK[plan.id] > PLAN_RANK[currentPlan.id]) {
    const startMs = new Date(currentSubscription.currentPeriodStart).getTime();
    const endMs = new Date(currentSubscription.currentPeriodEnd).getTime();
    const nowMs = now.getTime();
    if (endMs > startMs && endMs > nowMs) {
      const remainingRatio = Math.min(1, Math.max(0, (endMs - nowMs) / (endMs - startMs)));
      const oldPrice = getPlanPrice(currentPlan, currency, currentSubscription.billingInterval).billedTotal;
      prorationCredit = Math.round(oldPrice * remainingRatio * 100) / 100;
      prorationCredit = Math.min(prorationCredit, Math.max(0, subtotal - discountAmount));
    }
  }
  const taxableAmount = Math.max(0, subtotal - discountAmount - prorationCredit);
  const taxRatePct = Math.max(0, Math.min(50, plan.pricing.taxRatePct || 0));
  const taxAmount = currency === "UGX" ? Math.round(taxableAmount * taxRatePct / 100) : Math.round(taxableAmount * taxRatePct / 100 * 100) / 100;
  const total = currency === "UGX" ? Math.round(taxableAmount + taxAmount) : Math.round((taxableAmount + taxAmount) * 100) / 100;
  return {
    subtotal,
    discountAmount,
    prorationCredit,
    taxableAmount,
    taxRatePct,
    taxAmount,
    total,
    couponValid,
    couponReason
  };
}
function isSubscriptionEntitledForPaidFeatures(sub, now = /* @__PURE__ */ new Date()) {
  if (!sub) {
    return { entitled: false, readOnly: true, reason: "No active subscription found for this organization." };
  }
  const nowMs = now.getTime();
  if (sub.status === "active") {
    return { entitled: true, readOnly: false, reason: "Active subscription." };
  }
  if (sub.status === "trialing") {
    const endMs = sub.trialEndsAt ? new Date(sub.trialEndsAt).getTime() : new Date(sub.currentPeriodEnd).getTime();
    if (endMs > nowMs) return { entitled: true, readOnly: false, reason: "Active free trial." };
    return { entitled: false, readOnly: true, reason: "Free trial has expired. Your records remain safe and exportable." };
  }
  if (sub.status === "past_due") {
    const graceMs = sub.gracePeriodEndsAt ? new Date(sub.gracePeriodEndsAt).getTime() : 0;
    if (graceMs > nowMs) {
      return {
        entitled: true,
        readOnly: false,
        reason: "Payment past due \u2014 workspace active during grace period."
      };
    }
    return {
      entitled: false,
      readOnly: true,
      reason: "Grace period ended due to unpaid renewal. Records remain accessible for viewing and export."
    };
  }
  if (sub.status === "canceled") {
    const endMs = new Date(sub.currentPeriodEnd).getTime();
    if (sub.cancelAtPeriodEnd && endMs > nowMs) {
      return {
        entitled: true,
        readOnly: false,
        reason: `Canceled \u2014 full access continues until ${sub.currentPeriodEnd.slice(0, 10)}.`
      };
    }
    return {
      entitled: false,
      readOnly: true,
      reason: "Subscription canceled. Your records remain viewable and exportable."
    };
  }
  return {
    entitled: false,
    readOnly: true,
    reason: `Subscription is ${sub.status.replace(/_/g, " ")}. Upgrade or resolve billing to restore paid features.`
  };
}
function resolveEffectiveQuotas(plan, sub) {
  return {
    ...plan.quotas,
    ...sub.customQuotaOverrides || {}
  };
}
function getAiCreditBalance(plan, sub) {
  const quotas = resolveEffectiveQuotas(plan, sub);
  const monthlyAllowance = Math.max(0, quotas.monthlyAiCredits);
  const usedThisPeriod = Math.max(0, sub.aiCreditsUsedThisPeriod || 0);
  const addonCredits = Math.max(0, sub.addonCreditsRemaining || 0);
  const monthlyRemaining = Math.max(0, monthlyAllowance - usedThisPeriod);
  const remainingTotal = monthlyRemaining + addonCredits;
  const utilizationPct = monthlyAllowance > 0 ? Math.min(100, Math.round(usedThisPeriod / monthlyAllowance * 100)) : 100;
  return {
    monthlyAllowance,
    usedThisPeriod,
    addonCredits,
    remainingTotal,
    utilizationPct
  };
}
function evaluateFeatureAccess(params) {
  const meta = FEATURE_CATALOG.find((f) => f.key === params.feature);
  const requiredPlan = meta?.minPlan || "starter";
  if (params.feature === "data_export" || params.feature === "core_dashboard") {
    return {
      allowed: true,
      requiredPlan: "starter",
      reason: "Always enabled to protect access to your business records.",
      readOnlyDataSafe: true
    };
  }
  const state = isSubscriptionEntitledForPaidFeatures(params.subscription, params.now);
  if (!state.entitled || !params.subscription || !params.plan) {
    return {
      allowed: false,
      requiredPlan,
      reason: state.reason,
      readOnlyDataSafe: true
    };
  }
  const override = params.subscription.customFeatureOverrides?.[params.feature];
  const enabled = override !== void 0 ? override : Boolean(params.plan.features[params.feature]);
  if (!enabled) {
    return {
      allowed: false,
      requiredPlan,
      reason: `${meta?.label || params.feature} requires the ${requiredPlan.charAt(0).toUpperCase() + requiredPlan.slice(1)} plan or higher.`,
      readOnlyDataSafe: false
    };
  }
  return {
    allowed: true,
    requiredPlan,
    reason: `Included in ${params.plan.name}.`,
    readOnlyDataSafe: false
  };
}
function getAiCreditCost(params) {
  const isDeep = params.mode === "deep";
  const isSpecialist = params.specialist !== "auto" && params.specialist !== "executive";
  if (isDeep) return isSpecialist ? 8 : 5;
  return isSpecialist ? 3 : 2;
}
function computeSaasAnalytics(params) {
  const planMap = new Map(params.plans.map((p) => [p.id, p]));
  const activeSubs = params.subscriptions.filter((s) => s.status === "active");
  const trialingSubs = params.subscriptions.filter((s) => s.status === "trialing");
  const canceledSubs = params.subscriptions.filter((s) => s.status === "canceled" || s.status === "expired");
  let mrrUsd = 0;
  const revenueByPlan = {};
  for (const s of activeSubs) {
    const plan = planMap.get(s.planId);
    if (!plan) continue;
    const price = getPlanPrice(plan, "USD", s.billingInterval);
    mrrUsd += price.unitMonthly;
    if (!revenueByPlan[s.planId]) {
      revenueByPlan[s.planId] = { planName: plan.name, count: 0, mrrUsd: 0 };
    }
    revenueByPlan[s.planId].count += 1;
    revenueByPlan[s.planId].mrrUsd += price.unitMonthly;
  }
  const arrUsd = Math.round(mrrUsd * 12 * 100) / 100;
  const arpoUsd = activeSubs.length > 0 ? Math.round(mrrUsd / activeSubs.length * 100) / 100 : 0;
  const churnBase = activeSubs.length + canceledSubs.length;
  const churnRatePct = churnBase > 0 ? Math.round(canceledSubs.length / churnBase * 1e3) / 10 : 0;
  const successfulPayments = params.payments.filter((p) => p.status === "successful");
  const failedPayments = params.payments.filter((p) => p.status === "failed");
  const paymentAttemptsTotal = successfulPayments.length + failedPayments.length;
  const paymentSuccessRatePct = paymentAttemptsTotal > 0 ? Math.round(successfulPayments.length / paymentAttemptsTotal * 1e3) / 10 : 0;
  const failedPaymentRatePct = paymentAttemptsTotal > 0 ? Math.round(failedPayments.length / paymentAttemptsTotal * 1e3) / 10 : 0;
  const totalAiCreditsConsumed = params.aiTransactions.filter((t) => t.delta < 0).reduce((sum, t) => sum + Math.abs(t.delta), 0);
  return {
    totalOrganizations: params.subscriptions.length,
    activeSubscriptions: activeSubs.length,
    trialOrganizations: trialingSubs.length,
    canceledOrganizations: canceledSubs.length,
    pastDueOrganizations: params.subscriptions.filter((s) => s.status === "past_due").length,
    mrrUsd: Math.round(mrrUsd * 100) / 100,
    arrUsd,
    arpoUsd,
    churnRatePct,
    paymentSuccessRatePct,
    failedPaymentRatePct,
    totalSuccessfulPayments: successfulPayments.length,
    totalFailedPayments: failedPayments.length,
    totalAiCreditsConsumed,
    revenueByPlan: Object.values(revenueByPlan)
  };
}
function getRequiredFeatureForAiRequest(specialist, mode) {
  if (mode === "deep") return "advanced_ai";
  if (specialist === "reporting") return "ai_report_generation";
  if (["finance", "sales", "inventory", "hr", "operations"].includes(specialist)) {
    return "specialist_agents";
  }
  return "basic_ai";
}

// server/billing/providers.ts
import crypto from "node:crypto";
function getFlutterwaveRuntimeStatus() {
  const secretKey = (process.env.FLW_SECRET_KEY || "").trim();
  const publicKey = (process.env.FLW_PUBLIC_KEY || "").trim();
  const secretHash = (process.env.FLW_SECRET_HASH || "").trim();
  const envRaw = (process.env.FLW_ENV || "sandbox").trim().toLowerCase();
  const environment = envRaw === "production" ? "production" : "sandbox";
  const configured = Boolean(secretKey && publicKey);
  const webhookConfigured = Boolean(secretHash);
  return {
    configured,
    webhookConfigured,
    environment,
    hasPublicKey: Boolean(publicKey),
    hasSecretKey: Boolean(secretKey),
    googlePayEnvFlag: (process.env.GOOGLE_PAY_ENABLED || "").trim().toLowerCase() === "true"
  };
}
function verifyFlutterwaveWebhookSignature(headerHash) {
  const configuredHash = (process.env.FLW_SECRET_HASH || "").trim();
  if (!configuredHash || !headerHash) return false;
  const a = Buffer.from(configuredHash, "utf8");
  const b = Buffer.from(headerHash.trim(), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
async function initiateFlutterwaveCheckout(params) {
  const runtime = getFlutterwaveRuntimeStatus();
  if (!runtime.configured) {
    return {
      mode: "simulated_sandbox",
      providerReference: `sim_${params.txRef}`,
      message: "Flutterwave credentials (FLW_PUBLIC_KEY / FLW_SECRET_KEY) are not configured on this server. Running in Sandbox Verification Mode for testing."
    };
  }
  const secretKey = process.env.FLW_SECRET_KEY.trim();
  const resp = await fetch("https://api.flutterwave.com/v3/payments", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      tx_ref: params.txRef,
      amount: params.amount,
      currency: params.currency,
      redirect_url: params.redirectUrl,
      payment_options: params.paymentOptions,
      customer: {
        email: params.customerEmail,
        name: params.customerName
      },
      customizations: {
        title: params.title,
        description: params.description
      },
      meta: params.meta
    }),
    signal: AbortSignal.timeout(15e3)
  });
  if (!resp.ok) {
    const rawBody = await resp.text().catch(() => "");
    let detail = rawBody.slice(0, 200);
    try {
      const errJson = JSON.parse(rawBody);
      if (typeof errJson?.message === "string" && errJson.message.trim()) {
        detail = errJson.message.trim();
      }
    } catch {
    }
    throw new Error(`Flutterwave checkout error (HTTP ${resp.status}): ${detail || "Request rejected by payment provider."}`);
  }
  const payload = await resp.json().catch(() => ({}));
  if (payload.status !== "success" || !payload.data?.link) {
    throw new Error(payload.message || "Flutterwave did not return a checkout URL.");
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(payload.data.link);
  } catch {
    throw new Error("Payment provider returned an invalid checkout URL.");
  }
  if (parsedUrl.protocol !== "https:") {
    throw new Error("Rejected non-HTTPS checkout link from payment provider.");
  }
  return {
    mode: runtime.environment === "production" ? "flutterwave_live" : "flutterwave_sandbox",
    checkoutUrl: parsedUrl.toString(),
    providerReference: params.txRef,
    message: "Redirecting to Flutterwave secure checkout."
  };
}
async function verifyFlutterwaveTransaction(params) {
  const runtime = getFlutterwaveRuntimeStatus();
  if (!runtime.configured) {
    return {
      verified: false,
      status: "pending",
      txRef: params.txRef,
      amount: 0,
      currency: "USD",
      reason: "Flutterwave secret key is not configured on this server."
    };
  }
  const secretKey = process.env.FLW_SECRET_KEY.trim();
  const endpoint = params.providerTxId ? `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(params.providerTxId)}/verify` : `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(params.txRef)}`;
  const resp = await fetch(endpoint, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/json"
    },
    signal: AbortSignal.timeout(15e3)
  });
  if (!resp.ok) {
    return {
      verified: false,
      status: "failed",
      txRef: params.txRef,
      amount: 0,
      currency: "USD",
      reason: `Flutterwave verification HTTP ${resp.status}.`
    };
  }
  const json = await resp.json();
  const tx = json.data;
  if (json.status !== "success" || !tx) {
    return {
      verified: false,
      status: "failed",
      txRef: params.txRef,
      amount: 0,
      currency: "USD",
      reason: "Flutterwave verification returned no transaction record."
    };
  }
  const normalized = (tx.status || "").toLowerCase();
  return {
    verified: normalized === "successful",
    status: normalized === "successful" ? "successful" : normalized === "pending" ? "pending" : "failed",
    txRef: String(tx.tx_ref || params.txRef),
    providerTxId: tx.id !== void 0 ? String(tx.id) : void 0,
    amount: Number(tx.amount || 0),
    currency: String(tx.currency || "").toUpperCase(),
    paymentType: tx.payment_type,
    rawStatus: tx.status
  };
}
async function refundFlutterwaveTransaction(params) {
  const runtime = getFlutterwaveRuntimeStatus();
  if (!runtime.configured) {
    return {
      ok: true,
      status: "simulated_sandbox",
      message: "Refund recorded in sandbox mode (no live Flutterwave charge was refunded)."
    };
  }
  const secretKey = process.env.FLW_SECRET_KEY.trim();
  const resp = await fetch(
    `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(params.providerTxId)}/refund`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ amount: params.amount }),
      signal: AbortSignal.timeout(15e3)
    }
  );
  if (!resp.ok) {
    return {
      ok: false,
      status: "error",
      message: `Flutterwave refund request failed (HTTP ${resp.status}).`
    };
  }
  return {
    ok: true,
    status: "processed",
    message: "Refund submitted to Flutterwave."
  };
}
function isGooglePayEligible(config) {
  const runtime = getFlutterwaveRuntimeStatus();
  if (!config.googlePayEnabled || config.googlePayMerchantStatus !== "approved") {
    return {
      enabled: false,
      reason: "Google Pay is disabled until merchant country eligibility (e.g., Uganda launch verification) and payment processor tokenization approval are confirmed."
    };
  }
  if (!runtime.googlePayEnvFlag) {
    return {
      enabled: false,
      reason: "Server environment flag GOOGLE_PAY_ENABLED is false."
    };
  }
  return { enabled: true, reason: "Verified and active." };
}

// server/billing/store.ts
import crypto3 from "node:crypto";

// server/billing/repository.ts
import crypto2 from "node:crypto";
import fs from "node:fs";
import path from "node:path";
var CURRENT_SCHEMA_VERSION = 2;
function createInitialSaasState() {
  return {
    version: CURRENT_SCHEMA_VERSION,
    plans: createDefaultPlans(),
    aiCreditPacks: createDefaultAiCreditPacks(),
    addons: createDefaultAddons(),
    providerConfig: createDefaultProviderConfig(),
    subscriptions: {},
    billingProfiles: {},
    invoices: [],
    payments: [],
    paymentAttempts: [],
    webhookEvents: [],
    aiCreditTransactions: [],
    coupons: [],
    alertRules: [],
    refunds: [],
    auditLogs: [],
    orgAiConfigs: {},
    supportRequests: [],
    backupsMeta: [],
    lastMigratedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
function migrateSaasState(raw) {
  const base = createInitialSaasState();
  const parsed = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const fromVersion = typeof parsed.version === "number" && Number.isFinite(parsed.version) ? parsed.version : 0;
  const migrated = fromVersion < CURRENT_SCHEMA_VERSION;
  const state = {
    version: CURRENT_SCHEMA_VERSION,
    plans: Array.isArray(parsed.plans) && parsed.plans.length > 0 ? parsed.plans : base.plans,
    aiCreditPacks: Array.isArray(parsed.aiCreditPacks) && parsed.aiCreditPacks.length > 0 ? parsed.aiCreditPacks : base.aiCreditPacks,
    addons: Array.isArray(parsed.addons) && parsed.addons.length > 0 ? parsed.addons : base.addons,
    providerConfig: parsed.providerConfig ? { ...base.providerConfig, ...parsed.providerConfig } : base.providerConfig,
    subscriptions: parsed.subscriptions && typeof parsed.subscriptions === "object" ? parsed.subscriptions : {},
    billingProfiles: parsed.billingProfiles && typeof parsed.billingProfiles === "object" ? parsed.billingProfiles : {},
    invoices: Array.isArray(parsed.invoices) ? parsed.invoices : [],
    payments: Array.isArray(parsed.payments) ? parsed.payments : [],
    paymentAttempts: Array.isArray(parsed.paymentAttempts) ? parsed.paymentAttempts : [],
    webhookEvents: Array.isArray(parsed.webhookEvents) ? parsed.webhookEvents : [],
    aiCreditTransactions: Array.isArray(parsed.aiCreditTransactions) ? parsed.aiCreditTransactions : [],
    coupons: Array.isArray(parsed.coupons) ? parsed.coupons : [],
    alertRules: Array.isArray(parsed.alertRules) ? parsed.alertRules : [],
    refunds: Array.isArray(parsed.refunds) ? parsed.refunds : [],
    auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
    orgAiConfigs: parsed.orgAiConfigs && typeof parsed.orgAiConfigs === "object" ? parsed.orgAiConfigs : {},
    supportRequests: Array.isArray(parsed.supportRequests) ? parsed.supportRequests : [],
    backupsMeta: Array.isArray(parsed.backupsMeta) ? parsed.backupsMeta : [],
    lastMigratedAt: migrated ? (/* @__PURE__ */ new Date()).toISOString() : parsed.lastMigratedAt || (/* @__PURE__ */ new Date()).toISOString()
  };
  return { state, migrated, fromVersion };
}
var TransactionalBillingRepository = class {
  constructor(baseDir = path.resolve(process.cwd(), "data")) {
    this.cached = null;
    this.mutex = Promise.resolve();
    this.dataDir = path.resolve(baseDir);
    this.dbFile = path.join(this.dataDir, "saas-billing.json");
    this.backupDir = path.join(this.dataDir, "backups");
  }
  ensureDirs() {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true });
    }
    if (!fs.existsSync(this.backupDir)) {
      fs.mkdirSync(this.backupDir, { recursive: true });
    }
  }
  atomicWrite(filePath, content) {
    const tmpFile = `${filePath}.${process.pid}.${Date.now()}.${crypto2.randomBytes(3).toString("hex")}.tmp`;
    fs.writeFileSync(tmpFile, content, "utf-8");
    fs.renameSync(tmpFile, filePath);
  }
  load() {
    if (this.cached) return this.cached;
    this.ensureDirs();
    try {
      if (fs.existsSync(this.dbFile)) {
        const raw = JSON.parse(fs.readFileSync(this.dbFile, "utf-8"));
        const { state, migrated } = migrateSaasState(raw);
        this.cached = state;
        if (migrated) {
          this.persist(state);
        }
        return state;
      }
    } catch (err) {
      console.error("Failed to read billing store, initializing fresh v2 store:", err instanceof Error ? err.message : String(err));
    }
    const fresh = createInitialSaasState();
    this.cached = fresh;
    this.persist(fresh);
    return fresh;
  }
  persist(state) {
    this.cached = state;
    try {
      this.ensureDirs();
      this.atomicWrite(this.dbFile, JSON.stringify(state, null, 2));
    } catch (err) {
      console.error("Failed to persist billing store:", err instanceof Error ? err.message : String(err));
      throw new Error("Unable to persist billing state atomically.");
    }
  }
  /**
   * Executes a read-modify-write callback strictly serialized through an async mutex.
   * Rolls back in-memory cache if the callback throws before commit.
   */
  async withTransaction(fn, options) {
    const commit = options?.commit !== false;
    let release;
    const prev = this.mutex;
    this.mutex = new Promise((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      const current = this.load();
      const snapshot = structuredClone(current);
      try {
        const result = await fn(current);
        if (commit) {
          this.persist(current);
        }
        return result;
      } catch (err) {
        this.cached = snapshot;
        throw err;
      }
    } finally {
      release();
    }
  }
  /**
   * Creates a checksummed snapshot backup under data/backups/ and retains the most recent 10 files.
   */
  createBackup(createdBy) {
    this.ensureDirs();
    const state = this.load();
    const serialized = JSON.stringify(state, null, 2);
    const sha256 = crypto2.createHash("sha256").update(serialized, "utf8").digest("hex");
    const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
    const id = `bkp_${crypto2.randomBytes(5).toString("hex")}`;
    const filename = `saas-billing-${stamp}-${id}.json`;
    const targetPath = path.resolve(this.backupDir, filename);
    if (!targetPath.startsWith(this.backupDir + path.sep)) {
      throw new Error("Invalid backup target path.");
    }
    this.atomicWrite(targetPath, serialized);
    const meta = {
      id,
      filename,
      sha256,
      sizeBytes: Buffer.byteLength(serialized, "utf8"),
      schemaVersion: state.version,
      subscriptionCount: Object.keys(state.subscriptions).length,
      invoiceCount: state.invoices.length,
      paymentCount: state.payments.length,
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      createdBy
    };
    state.backupsMeta.unshift(meta);
    if (state.backupsMeta.length > 10) {
      const evicted = state.backupsMeta.splice(10);
      for (const old of evicted) {
        const oldPath = path.resolve(this.backupDir, path.basename(old.filename));
        if (oldPath.startsWith(this.backupDir + path.sep) && fs.existsSync(oldPath)) {
          fs.unlinkSync(oldPath);
        }
      }
    }
    this.persist(state);
    return meta;
  }
  /**
   * Restores billing state from a previously recorded backup after verifying its SHA-256 checksum.
   */
  restoreBackup(filename) {
    this.ensureDirs();
    const safeName = path.basename(filename);
    const state = this.load();
    const recorded = state.backupsMeta.find((b) => b.filename === safeName);
    if (!recorded) {
      throw new Error("Backup record not found in registry.");
    }
    const targetPath = path.resolve(this.backupDir, safeName);
    if (!targetPath.startsWith(this.backupDir + path.sep) || !fs.existsSync(targetPath)) {
      throw new Error("Backup file is missing or invalid.");
    }
    const rawText = fs.readFileSync(targetPath, "utf-8");
    const actualHash = crypto2.createHash("sha256").update(rawText, "utf8").digest("hex");
    if (actualHash !== recorded.sha256) {
      throw new Error("Backup integrity check failed (SHA-256 mismatch). Restore aborted.");
    }
    const { state: restored } = migrateSaasState(JSON.parse(rawText));
    restored.backupsMeta = state.backupsMeta;
    this.persist(restored);
    return restored;
  }
  getStatus() {
    const state = this.load();
    const requested = (process.env.BILLING_STORAGE_BACKEND || "file_transactional").trim().toLowerCase();
    return {
      activeBackend: "file_transactional",
      requestedBackend: requested,
      schemaVersion: state.version,
      durableMultiInstance: false,
      firestoreAdminReady: false,
      notes: "Using mutex-serialized atomic local JSON storage with SHA-256 backups. For multi-instance cloud durability via Firebase Admin SDK, upgrade the GCP project from Starter Tier and attach roles/datastore.user.",
      backupCount: state.backupsMeta.length,
      lastBackupAt: state.backupsMeta[0]?.createdAt
    };
  }
};
var defaultBillingRepo = new TransactionalBillingRepository();

// server/billing/store.ts
function loadSaasState() {
  return defaultBillingRepo.load();
}
function saveSaasState(state) {
  defaultBillingRepo.persist(state);
}
function withBillingTransaction(fn, options) {
  return defaultBillingRepo.withTransaction(fn, options);
}
function newId(prefix) {
  return `${prefix}_${crypto3.randomBytes(6).toString("hex")}`;
}
function appendSubscriptionAudit(state, entry) {
  state.auditLogs.unshift({
    id: newId("saud"),
    ...entry,
    createdAt: (/* @__PURE__ */ new Date()).toISOString()
  });
  if (state.auditLogs.length > 1e3) {
    state.auditLogs = state.auditLogs.slice(0, 1e3);
  }
}
function nextInvoiceNumber(state) {
  const year = (/* @__PURE__ */ new Date()).getUTCFullYear();
  const seq = String(state.invoices.length + 1).padStart(5, "0");
  return `MBMS-${year}-${seq}`;
}

// server/security.ts
var VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
function isValidEntityId(value) {
  return typeof value === "string" && VALID_ID_REGEX.test(value);
}
var SlidingWindowRateLimiter = class {
  constructor() {
    this.buckets = /* @__PURE__ */ new Map();
  }
  allow(key, maxRequests, windowMs, now = Date.now()) {
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (existing.count >= maxRequests) return false;
    existing.count += 1;
    return true;
  }
  prune(now = Date.now()) {
    for (const [key, bucket] of this.buckets.entries()) {
      if (bucket.resetAt <= now) {
        this.buckets.delete(key);
      }
    }
  }
};
function sanitizePublicError(raw, fallback = "An unexpected error occurred.") {
  const msg = raw instanceof Error ? raw.message : typeof raw === "string" ? raw : fallback;
  return msg.replace(/FLWSECK[_A-Z0-9-]+/gi, "[REDACTED_KEY]").replace(/FLWPUBK[_A-Z0-9-]+/gi, "[REDACTED_KEY]").replace(/sk-[a-zA-Z0-9_-]{12,}/g, "[REDACTED_KEY]").replace(/AIza[a-zA-Z0-9_-]{20,}/g, "[REDACTED_KEY]").slice(0, 320);
}
function securityHeadersMiddleware(req, res, next) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (req.originalUrl.startsWith("/api")) {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Pragma", "no-cache");
  }
  next();
}

// server/billing/router.ts
var PLATFORM_ADMIN_EMAIL = "humphreypatrick269@gmail.com";
var billingRateLimiter = new SlidingWindowRateLimiter();
function checkRateLimit(key, maxRequests = 60, windowMs = 6e4) {
  return billingRateLimiter.allow(key, maxRequests, windowMs);
}
function isPlatformAdminUser(user) {
  return Boolean(user?.emailVerified && user.email?.toLowerCase() === PLATFORM_ADMIN_EMAIL.toLowerCase());
}
async function fetchOrgMemberRole(cfg, idToken, orgId, uid) {
  if (!cfg.projectId || !cfg.databaseId) {
    return { ok: false, reason: "Firestore configuration missing on server." };
  }
  const safeOrg = encodeURIComponent(orgId);
  const safeUid = encodeURIComponent(uid);
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cfg.projectId
  )}/databases/${encodeURIComponent(cfg.databaseId)}/documents/organizations/${safeOrg}/members/${safeUid}`;
  try {
    const resp = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${idToken}` },
      signal: AbortSignal.timeout(8e3)
    });
    if (resp.status === 404 || resp.status === 403) {
      return { ok: false, reason: "Not an active member of this organization." };
    }
    if (!resp.ok) {
      return { ok: false, reason: `Membership check failed (HTTP ${resp.status}).` };
    }
    const doc = await resp.json();
    const status = doc.fields?.status?.stringValue || "active";
    const role = doc.fields?.role?.stringValue || "employee";
    if (status !== "active") {
      return { ok: false, reason: "Organization membership is not active." };
    }
    return { ok: true, role, status };
  } catch (err) {
    console.error("Membership verification error:", err instanceof Error ? err.message : String(err));
    return { ok: false, reason: "Unable to verify organization membership." };
  }
}
function addDaysIso(base, days) {
  const d = new Date(base.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString();
}
function addBillingPeriodIso(base, interval) {
  const d = new Date(base.getTime());
  if (interval === "annual") {
    d.setUTCFullYear(d.getUTCFullYear() + 1);
  } else {
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return d.toISOString();
}
function ensureMonthlyReset(sub, now = /* @__PURE__ */ new Date()) {
  if (!sub.aiCreditsResetAt || new Date(sub.aiCreditsResetAt).getTime() <= now.getTime()) {
    sub.aiCreditsUsedThisPeriod = 0;
    sub.aiCreditsResetAt = addBillingPeriodIso(now, "monthly");
    return true;
  }
  return false;
}
function finalizeVerifiedPayment(params) {
  const { state, txRef, providerTxId, amount, currency, paymentMethod, environment, actorUid, actorEmail } = params;
  const existingPaid = state.payments.find((p) => p.txRef === txRef && p.status === "successful");
  if (existingPaid) {
    return { ok: true, duplicate: true, payment: existingPaid };
  }
  const attempt = state.paymentAttempts.find((a) => a.txRef === txRef);
  if (!attempt) {
    return { ok: false, reason: `Unknown transaction reference: ${txRef}.` };
  }
  if (attempt.currency.toUpperCase() !== currency.toUpperCase()) {
    return { ok: false, reason: `Currency mismatch: expected ${attempt.currency}, received ${currency}.` };
  }
  const tolerance = attempt.currency === "UGX" ? 1 : 0.01;
  if (amount + tolerance < attempt.expectedAmount) {
    return {
      ok: false,
      reason: `Amount mismatch: expected ${attempt.expectedAmount} ${attempt.currency}, received ${amount} ${currency}.`
    };
  }
  const now = /* @__PURE__ */ new Date();
  const nowIso = now.toISOString();
  const sub = state.subscriptions[attempt.orgId];
  if (!sub) {
    return { ok: false, reason: "Associated organization subscription not found." };
  }
  const invoiceId = newId("inv");
  const invoiceNumber = nextInvoiceNumber(state);
  let invoice;
  if (attempt.creditPackId) {
    const pack = state.aiCreditPacks.find((p) => p.id === attempt.creditPackId);
    if (!pack) return { ok: false, reason: "AI credit pack not found." };
    sub.addonCreditsRemaining = (sub.addonCreditsRemaining || 0) + pack.credits;
    sub.updatedAt = nowIso;
    const plan = state.plans.find((p) => p.id === sub.planId) || state.plans[0];
    const balanceAfter = getAiCreditBalance(plan, sub).remainingTotal;
    state.aiCreditTransactions.unshift({
      id: newId("aic"),
      orgId: sub.orgId,
      userId: actorUid,
      userEmail: actorEmail,
      feature: "basic_ai",
      specialist: "credit_pack",
      delta: pack.credits,
      balanceAfter,
      note: `Purchased ${pack.name} (${txRef})`,
      createdAt: nowIso
    });
    invoice = {
      id: invoiceId,
      invoiceNumber,
      orgId: sub.orgId,
      orgName: sub.orgName,
      planId: sub.planId,
      kind: "ai_credits",
      description: `AI Credit Pack \u2014 ${pack.name}`,
      currency: attempt.currency,
      subtotal: attempt.subtotal,
      discountAmount: attempt.discountAmount,
      prorationCredit: 0,
      taxAmount: attempt.taxAmount,
      taxRatePct: 0,
      total: attempt.expectedAmount,
      status: "paid",
      paymentRef: txRef,
      paymentMethod,
      issuedAt: nowIso,
      paidAt: nowIso,
      dueDate: nowIso.slice(0, 10)
    };
    appendSubscriptionAudit(state, {
      orgId: sub.orgId,
      actorUid,
      actorEmail,
      action: "ai_credits_purchased",
      summary: `Verified payment ${txRef}: granted ${pack.credits} AI credits (${attempt.expectedAmount} ${attempt.currency}).`
    });
  } else {
    const targetPlanId = attempt.planId || sub.planId;
    const targetPlan = state.plans.find((p) => p.id === targetPlanId);
    if (!targetPlan) return { ok: false, reason: "Target plan not found." };
    const interval = attempt.billingInterval || sub.billingInterval || "monthly";
    const isUpgrade = PLAN_RANK[targetPlanId] > PLAN_RANK[sub.planId];
    sub.planId = targetPlanId;
    sub.status = "active";
    sub.billingInterval = interval;
    sub.currency = attempt.currency;
    sub.currentPeriodStart = nowIso;
    sub.currentPeriodEnd = addBillingPeriodIso(now, interval);
    sub.trialEndsAt = void 0;
    sub.gracePeriodEndsAt = void 0;
    sub.cancelAtPeriodEnd = false;
    sub.canceledAt = void 0;
    sub.pausedAt = void 0;
    sub.pendingDowngradePlanId = void 0;
    sub.pendingDowngradeInterval = void 0;
    sub.autoRenew = attempt.recurringConsent && attempt.paymentMethod === "card";
    sub.paymentMethodType = attempt.paymentMethod;
    sub.paymentProvider = "flutterwave";
    sub.aiCreditsUsedThisPeriod = 0;
    sub.aiCreditsResetAt = addBillingPeriodIso(now, "monthly");
    sub.updatedAt = nowIso;
    if (attempt.couponCode) {
      sub.appliedCouponCode = attempt.couponCode;
      const coupon = state.coupons.find((c) => c.code.toUpperCase() === attempt.couponCode.toUpperCase());
      if (coupon) coupon.redemptionsCount += 1;
    }
    invoice = {
      id: invoiceId,
      invoiceNumber,
      orgId: sub.orgId,
      orgName: sub.orgName,
      planId: targetPlanId,
      kind: isUpgrade ? "upgrade" : "subscription",
      description: `${targetPlan.name} Plan (${interval})`,
      currency: attempt.currency,
      subtotal: attempt.subtotal,
      discountAmount: attempt.discountAmount,
      prorationCredit: attempt.prorationCredit,
      taxAmount: attempt.taxAmount,
      taxRatePct: targetPlan.pricing.taxRatePct,
      total: attempt.expectedAmount,
      couponCode: attempt.couponCode,
      status: "paid",
      paymentRef: txRef,
      paymentMethod,
      issuedAt: nowIso,
      paidAt: nowIso,
      dueDate: nowIso.slice(0, 10)
    };
    appendSubscriptionAudit(state, {
      orgId: sub.orgId,
      actorUid,
      actorEmail,
      action: isUpgrade ? "plan_upgraded" : "subscription_activated",
      summary: `Verified payment ${txRef}: activated ${targetPlan.name} (${interval}) for ${attempt.expectedAmount} ${attempt.currency}.`
    });
  }
  const payment = {
    id: newId("pay"),
    orgId: sub.orgId,
    invoiceId,
    txRef,
    providerTxId,
    provider: "flutterwave",
    environment,
    amount,
    currency: attempt.currency,
    paymentMethod,
    status: "successful",
    verifiedOnServer: true,
    createdAt: attempt.createdAt,
    verifiedAt: nowIso
  };
  attempt.status = "verified";
  attempt.updatedAt = nowIso;
  state.invoices.unshift(invoice);
  state.payments.unshift(payment);
  saveSaasState(state);
  return { ok: true, invoice, payment };
}
async function enforceAndMeterAiRequest(params) {
  const { orgId, user, idToken, cfg, specialist, mode } = params;
  if (!orgId) {
    return {
      allowed: false,
      status: 400,
      error: "Organization identifier (orgId) is required to validate subscription entitlement."
    };
  }
  if (!isPlatformAdminUser(user)) {
    const memberCheck = await fetchOrgMemberRole(cfg, idToken, orgId, user.localId);
    if (!memberCheck.ok) {
      return { allowed: false, status: 403, error: memberCheck.reason || "Unauthorized organization access." };
    }
  }
  const state = loadSaasState();
  const sub = state.subscriptions[orgId];
  if (!sub) {
    return {
      allowed: false,
      status: 402,
      error: "No active subscription found for this organization. Start your 14-day Free Trial or select a plan under Subscription & Billing."
    };
  }
  const now = /* @__PURE__ */ new Date();
  ensureMonthlyReset(sub, now);
  const plan = state.plans.find((p) => p.id === sub.planId);
  if (!plan) {
    return { allowed: false, status: 402, error: "Subscription plan configuration not found." };
  }
  const requiredFeature = getRequiredFeatureForAiRequest(specialist, mode);
  const access = evaluateFeatureAccess({ subscription: sub, plan, feature: requiredFeature, now });
  if (!access.allowed) {
    return {
      allowed: false,
      status: 403,
      error: access.reason,
      requiredPlan: access.requiredPlan,
      feature: requiredFeature
    };
  }
  const cost = getAiCreditCost({ specialist, mode });
  const balance = getAiCreditBalance(plan, sub);
  if (balance.remainingTotal < cost) {
    return {
      allowed: false,
      status: 402,
      error: `Insufficient AI credits (${balance.remainingTotal} remaining, ${cost} required). Purchase an AI Credit Pack or upgrade your plan.`,
      requiredPlan: access.requiredPlan,
      feature: requiredFeature
    };
  }
  const monthlyRemaining = Math.max(0, balance.monthlyAllowance - sub.aiCreditsUsedThisPeriod);
  let deductedFromMonthly = 0;
  let deductedFromAddon = 0;
  if (monthlyRemaining >= cost) {
    deductedFromMonthly = cost;
    sub.aiCreditsUsedThisPeriod += cost;
  } else {
    deductedFromMonthly = monthlyRemaining;
    deductedFromAddon = cost - monthlyRemaining;
    sub.aiCreditsUsedThisPeriod = balance.monthlyAllowance;
    sub.addonCreditsRemaining = Math.max(0, sub.addonCreditsRemaining - deductedFromAddon);
  }
  sub.updatedAt = now.toISOString();
  const updatedBalance = getAiCreditBalance(plan, sub);
  state.aiCreditTransactions.unshift({
    id: newId("aic"),
    orgId,
    userId: user.localId,
    userEmail: user.email || "",
    feature: requiredFeature === "specialist_agents" ? "specialist_agents" : requiredFeature === "ai_report_generation" ? "ai_report_generation" : requiredFeature === "advanced_ai" ? "advanced_ai" : "basic_ai",
    specialist,
    delta: -cost,
    balanceAfter: updatedBalance.remainingTotal,
    note: `${specialist} (${mode}) analysis`,
    createdAt: now.toISOString()
  });
  if (state.aiCreditTransactions.length > 5e3) {
    state.aiCreditTransactions = state.aiCreditTransactions.slice(0, 5e3);
  }
  saveSaasState(state);
  return {
    allowed: true,
    creditCost: cost,
    creditsRemaining: updatedBalance.remainingTotal,
    planId: sub.planId,
    deductedFromMonthly,
    deductedFromAddon
  };
}
function refundAiCreditsForFailure(params) {
  const { orgId, user, deductedFromMonthly, deductedFromAddon, reason } = params;
  const totalRefund = deductedFromMonthly + deductedFromAddon;
  if (totalRefund <= 0) return;
  const state = loadSaasState();
  const sub = state.subscriptions[orgId];
  if (!sub) return;
  const plan = state.plans.find((p) => p.id === sub.planId);
  if (!plan) return;
  sub.aiCreditsUsedThisPeriod = Math.max(0, sub.aiCreditsUsedThisPeriod - deductedFromMonthly);
  sub.addonCreditsRemaining = (sub.addonCreditsRemaining || 0) + deductedFromAddon;
  sub.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  const updatedBalance = getAiCreditBalance(plan, sub);
  state.aiCreditTransactions.unshift({
    id: newId("aic"),
    orgId,
    userId: user.localId,
    userEmail: user.email || "",
    feature: "basic_ai",
    specialist: "refund_on_error",
    delta: totalRefund,
    balanceAfter: updatedBalance.remainingTotal,
    note: `Auto-refund after analysis error: ${reason.slice(0, 120)}`,
    createdAt: sub.updatedAt
  });
  saveSaasState(state);
}
var InitTrialSchema = z2.object({
  orgId: z2.string().min(1).max(128),
  orgName: z2.string().min(1).max(140),
  currency: z2.enum(["USD", "UGX", "EUR", "GBP", "KES"]).optional().default("USD")
});
var QuoteSchema = z2.object({
  orgId: z2.string().min(1).max(128),
  planId: z2.enum(["starter", "growth", "business", "enterprise"]),
  interval: z2.enum(["monthly", "annual"]),
  currency: z2.enum(["USD", "UGX", "EUR", "GBP", "KES"]),
  couponCode: z2.string().max(40).optional()
});
var CheckoutSchema = z2.object({
  orgId: z2.string().min(1).max(128),
  planId: z2.enum(["starter", "growth", "business", "enterprise"]).optional(),
  creditPackId: z2.string().max(60).optional(),
  interval: z2.enum(["monthly", "annual"]).optional().default("monthly"),
  currency: z2.enum(["USD", "UGX", "EUR", "GBP", "KES"]),
  couponCode: z2.string().max(40).optional(),
  paymentMethod: z2.enum(["card", "mobile_money", "bank_transfer"]).default("card"),
  recurringConsent: z2.boolean().default(false),
  redirectUrl: z2.string().url().max(500).optional()
});
var VerifyPaymentSchema = z2.object({
  orgId: z2.string().min(1).max(128),
  txRef: z2.string().min(4).max(128),
  providerTxId: z2.string().max(128).optional(),
  sandboxOutcome: z2.enum(["successful", "failed"]).optional()
});
var DowngradeSchema = z2.object({
  orgId: z2.string().min(1).max(128),
  planId: z2.enum(["starter", "growth", "business"]),
  interval: z2.enum(["monthly", "annual"]),
  immediate: z2.boolean().optional().default(false)
});
var CancelSchema = z2.object({
  orgId: z2.string().min(1).max(128),
  immediate: z2.boolean().optional().default(false),
  reason: z2.string().max(300).optional()
});
var BillingProfileSchema = z2.object({
  orgId: z2.string().min(1).max(128),
  billingEmail: z2.string().email().max(200),
  legalName: z2.string().min(1).max(160),
  address: z2.string().max(300),
  country: z2.string().min(2).max(80),
  taxId: z2.string().max(60).optional(),
  preferredCurrency: z2.enum(["USD", "UGX", "EUR", "GBP", "KES"])
});
var AlertRuleSchema = z2.object({
  orgId: z2.string().min(1).max(128),
  name: z2.string().min(2).max(120),
  category: z2.enum(["inventory", "finance", "sales", "operations", "anomaly", "escalation"]),
  channel: z2.enum(["in_app", "email", "webhook"]),
  thresholdSummary: z2.string().min(2).max(200),
  schedule: z2.enum(["realtime", "daily", "weekly"])
});
function createBillingRouter(verifyToken, cfg) {
  const router = express.Router();
  const asyncHandler = (fn) => (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
  async function requireAuth(req, res) {
    const authHeader = req.headers.authorization;
    const { user, reason } = await verifyToken(authHeader);
    if (!user || !authHeader) {
      res.status(401).json({ error: reason || "Authentication required." });
      return null;
    }
    return { user, idToken: authHeader.slice(7).trim() };
  }
  async function requireOrgAccess(req, res, orgId, requireAdmin = false) {
    const authRes = await requireAuth(req, res);
    if (!authRes) return null;
    if (!isValidEntityId(orgId)) {
      res.status(400).json({ error: "Invalid organization identifier format." });
      return null;
    }
    const { user, idToken } = authRes;
    const platformAdmin = isPlatformAdminUser(user);
    if (platformAdmin) {
      return { user, idToken, isPlatformAdmin: true };
    }
    const mem = await fetchOrgMemberRole(cfg, idToken, orgId, user.localId);
    if (!mem.ok) {
      res.status(403).json({ error: mem.reason || "Organization access denied." });
      return null;
    }
    if (requireAdmin && mem.role !== "admin") {
      res.status(403).json({ error: "Only an organization Administrator or billing owner can perform this action." });
      return null;
    }
    return { user, idToken, isPlatformAdmin: false };
  }
  async function requirePlatformAdmin(req, res) {
    const authRes = await requireAuth(req, res);
    if (!authRes) return null;
    if (!isPlatformAdminUser(authRes.user)) {
      res.status(403).json({ error: "Platform Super Administrator access required." });
      return null;
    }
    return authRes.user;
  }
  router.get("/billing/catalog", (_req, res) => {
    const state = loadSaasState();
    const runtime = getFlutterwaveRuntimeStatus();
    const gpay = isGooglePayEligible(state.providerConfig);
    res.json({
      plans: state.plans.filter((p) => !p.archived).sort((a, b) => a.sortOrder - b.sortOrder),
      features: FEATURE_CATALOG,
      aiCreditPacks: state.aiCreditPacks.filter((p) => p.enabled),
      addons: state.addons.filter((a) => a.enabled),
      providerStatus: {
        flutterwaveEnabled: state.providerConfig.flutterwaveEnabled,
        flutterwaveConfigured: runtime.configured,
        flutterwaveEnvironment: runtime.configured ? runtime.environment : "simulated_sandbox",
        webhookConfigured: runtime.webhookConfigured,
        ugandaMobileMoneyEnabled: state.providerConfig.ugandaMobileMoneyEnabled,
        googlePayEnabled: gpay.enabled,
        googlePayReason: gpay.reason,
        aiCreditPacksEnabled: state.providerConfig.aiCreditPacksEnabled,
        gracePeriodDays: state.providerConfig.gracePeriodDays
      }
    });
  });
  router.get("/billing/subscription/:orgId", asyncHandler(async (req, res) => {
    const orgId = String(req.params.orgId || "").trim();
    const authCtx = await requireOrgAccess(req, res, orgId, false);
    if (!authCtx) return;
    const state = loadSaasState();
    const sub = state.subscriptions[orgId] || null;
    if (sub) {
      const reset = ensureMonthlyReset(sub);
      if (reset) saveSaasState(state);
    }
    const plan = sub ? state.plans.find((p) => p.id === sub.planId) || null : null;
    const entitlementState = isSubscriptionEntitledForPaidFeatures(sub);
    const quotas = sub && plan ? resolveEffectiveQuotas(plan, sub) : null;
    const aiBalance = sub && plan ? getAiCreditBalance(plan, sub) : null;
    const featureAccess = {};
    for (const f of FEATURE_CATALOG) {
      featureAccess[f.key] = evaluateFeatureAccess({
        subscription: sub,
        plan,
        feature: f.key
      });
    }
    res.json({
      subscription: sub,
      plan,
      entitlementState,
      quotas,
      aiBalance,
      featureAccess,
      billingProfile: state.billingProfiles[orgId] || null,
      invoices: state.invoices.filter((i) => i.orgId === orgId),
      payments: state.payments.filter((p) => p.orgId === orgId),
      aiTransactions: state.aiCreditTransactions.filter((t) => t.orgId === orgId).slice(0, 150),
      alertRules: state.alertRules.filter((r) => r.orgId === orgId),
      auditLogs: state.auditLogs.filter((a) => a.orgId === orgId).slice(0, 60),
      isPlatformAdmin: authCtx.isPlatformAdmin
    });
  }));
  router.post("/billing/organizations/init-trial", asyncHandler(async (req, res) => {
    if (!await requireAuth(req, res)) return;
    const parsed = InitTrialSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid trial initialization request." });
      return;
    }
    const authCtx = await requireOrgAccess(req, res, parsed.data.orgId, true);
    if (!authCtx) return;
    const state = loadSaasState();
    if (state.subscriptions[parsed.data.orgId]) {
      res.json({ subscription: state.subscriptions[parsed.data.orgId], created: false });
      return;
    }
    const trialPlan = state.plans.find((p) => p.id === "trial") || state.plans[0];
    const now = /* @__PURE__ */ new Date();
    const trialDays = Math.max(1, trialPlan.trialDays || 14);
    const trialEnd = addDaysIso(now, trialDays);
    const nowIso = now.toISOString();
    const sub = {
      orgId: parsed.data.orgId,
      orgName: parsed.data.orgName,
      ownerUid: authCtx.user.localId,
      ownerEmail: authCtx.user.email || "",
      planId: "trial",
      status: "trialing",
      billingInterval: "monthly",
      currency: parsed.data.currency,
      currentPeriodStart: nowIso,
      currentPeriodEnd: trialEnd,
      trialEndsAt: trialEnd,
      cancelAtPeriodEnd: false,
      autoRenew: false,
      paymentMethodType: "none",
      paymentProvider: "none",
      addonCreditsRemaining: 0,
      aiCreditsUsedThisPeriod: 0,
      aiCreditsResetAt: addBillingPeriodIso(now, "monthly"),
      createdAt: nowIso,
      updatedAt: nowIso
    };
    state.subscriptions[parsed.data.orgId] = sub;
    if (!state.billingProfiles[parsed.data.orgId]) {
      state.billingProfiles[parsed.data.orgId] = {
        orgId: parsed.data.orgId,
        billingEmail: authCtx.user.email || "",
        legalName: parsed.data.orgName,
        address: "",
        country: parsed.data.currency === "UGX" ? "UG" : "US",
        preferredCurrency: parsed.data.currency,
        updatedAt: nowIso
      };
    }
    appendSubscriptionAudit(state, {
      orgId: parsed.data.orgId,
      actorUid: authCtx.user.localId,
      actorEmail: authCtx.user.email || "",
      action: "trial_started",
      summary: `Started ${trialDays}-day Free Trial (no payment card required).`
    });
    saveSaasState(state);
    res.status(201).json({ subscription: sub, created: true });
  }));
  router.post("/billing/quote", asyncHandler(async (req, res) => {
    if (!await requireAuth(req, res)) return;
    const parsed = QuoteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid quote request." });
      return;
    }
    const authCtx = await requireOrgAccess(req, res, parsed.data.orgId, false);
    if (!authCtx) return;
    const state = loadSaasState();
    const targetPlan = state.plans.find((p) => p.id === parsed.data.planId && !p.archived);
    if (!targetPlan) {
      res.status(404).json({ error: "Requested plan not found." });
      return;
    }
    const currentSub = state.subscriptions[parsed.data.orgId] || null;
    const currentPlan = currentSub ? state.plans.find((p) => p.id === currentSub.planId) || null : null;
    const coupon = parsed.data.couponCode ? state.coupons.find((c) => c.code.toUpperCase() === parsed.data.couponCode.trim().toUpperCase()) || null : null;
    const quote = calculateCheckoutTotal({
      plan: targetPlan,
      currency: parsed.data.currency,
      interval: parsed.data.interval,
      coupon,
      currentSubscription: currentSub,
      currentPlan
    });
    res.json({
      planId: targetPlan.id,
      planName: targetPlan.name,
      interval: parsed.data.interval,
      currency: parsed.data.currency,
      ...quote,
      couponNotFound: Boolean(parsed.data.couponCode && !coupon)
    });
  }));
  router.post("/billing/checkout/initiate", asyncHandler(async (req, res) => {
    if (!checkRateLimit(`checkout_${req.ip}`, 30, 6e4)) {
      res.status(429).json({ error: "Too many checkout requests. Please wait a moment." });
      return;
    }
    if (!await requireAuth(req, res)) return;
    const parsed = CheckoutSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid checkout parameters." });
      return;
    }
    const authCtx = await requireOrgAccess(req, res, parsed.data.orgId, true);
    if (!authCtx) return;
    const state = loadSaasState();
    if (!state.providerConfig.flutterwaveEnabled) {
      res.status(503).json({ error: "Payments are temporarily paused by the platform administrator." });
      return;
    }
    const sub = state.subscriptions[parsed.data.orgId];
    if (!sub) {
      res.status(400).json({ error: "Initialize your organization subscription before checkout." });
      return;
    }
    if (!parsed.data.planId && !parsed.data.creditPackId) {
      res.status(400).json({ error: "Specify either a planId or a creditPackId." });
      return;
    }
    let expectedAmount = 0;
    let subtotal = 0;
    let discountAmount = 0;
    let prorationCredit = 0;
    let taxAmount = 0;
    let description = "";
    let validCouponCode;
    if (parsed.data.creditPackId) {
      if (!state.providerConfig.aiCreditPacksEnabled) {
        res.status(403).json({ error: "AI credit pack purchases are currently disabled by the platform administrator." });
        return;
      }
      const pack = state.aiCreditPacks.find((p) => p.id === parsed.data.creditPackId && p.enabled);
      if (!pack) {
        res.status(404).json({ error: "AI credit pack not found." });
        return;
      }
      subtotal = pack.prices[parsed.data.currency] ?? pack.prices.USD;
      expectedAmount = subtotal;
      description = `Meridian BMS ${pack.name}`;
    } else if (parsed.data.planId) {
      const targetPlan = state.plans.find((p) => p.id === parsed.data.planId && !p.archived);
      if (!targetPlan) {
        res.status(404).json({ error: "Selected plan not found." });
        return;
      }
      if (parsed.data.paymentMethod === "card" && !parsed.data.recurringConsent) {
        res.status(400).json({ error: "Explicit recurring billing consent is required for card subscriptions." });
        return;
      }
      const currentPlan = state.plans.find((p) => p.id === sub.planId) || null;
      const coupon = parsed.data.couponCode ? state.coupons.find((c) => c.code.toUpperCase() === parsed.data.couponCode.trim().toUpperCase()) || null : null;
      const quote = calculateCheckoutTotal({
        plan: targetPlan,
        currency: parsed.data.currency,
        interval: parsed.data.interval,
        coupon,
        currentSubscription: sub,
        currentPlan
      });
      subtotal = quote.subtotal;
      discountAmount = quote.discountAmount;
      prorationCredit = quote.prorationCredit;
      taxAmount = quote.taxAmount;
      expectedAmount = quote.total;
      if (quote.couponValid && coupon) validCouponCode = coupon.code;
      description = `Meridian BMS ${targetPlan.name} (${parsed.data.interval})`;
    }
    if (parsed.data.paymentMethod === "mobile_money") {
      if (parsed.data.currency !== "UGX") {
        res.status(400).json({ error: "Uganda Mobile Money is only available for UGX payments. Switch currency to UGX or choose Card / Bank Transfer." });
        return;
      }
      if (!state.providerConfig.ugandaMobileMoneyEnabled) {
        res.status(403).json({ error: "Uganda Mobile Money is currently disabled by the platform administrator." });
        return;
      }
    }
    const txRef = `MBMS-${Date.now()}-${crypto4.randomBytes(4).toString("hex").toUpperCase()}`;
    const paymentOptions = parsed.data.paymentMethod === "mobile_money" ? "mobilemoneyuganda" : parsed.data.paymentMethod === "bank_transfer" ? "banktransfer" : "card";
    let redirectBase = process.env.APP_URL || "http://localhost:3000";
    if (parsed.data.redirectUrl) {
      try {
        const parsedRedirect = new URL(parsed.data.redirectUrl);
        if (parsedRedirect.protocol === "https:" || parsedRedirect.protocol === "http:") {
          redirectBase = parsedRedirect.toString();
        }
      } catch {
      }
    }
    let initResult;
    try {
      initResult = await initiateFlutterwaveCheckout({
        txRef,
        amount: expectedAmount,
        currency: parsed.data.currency,
        customerEmail: state.billingProfiles[parsed.data.orgId]?.billingEmail || authCtx.user.email || "",
        customerName: sub.orgName,
        title: "Meridian BMS Subscription",
        description,
        redirectUrl: redirectBase,
        paymentOptions,
        meta: {
          orgId: parsed.data.orgId,
          planId: parsed.data.planId || "",
          creditPackId: parsed.data.creditPackId || "",
          interval: parsed.data.interval
        }
      });
    } catch (err) {
      const message = sanitizePublicError(err, "Unable to reach Flutterwave checkout.");
      console.error("Checkout initiation failed:", message);
      res.status(502).json({ error: message });
      return;
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const attemptEnv = initResult.mode === "flutterwave_live" ? "production" : initResult.mode === "flutterwave_sandbox" ? "sandbox" : "simulated_sandbox";
    state.paymentAttempts.unshift({
      id: newId("att"),
      txRef,
      orgId: parsed.data.orgId,
      planId: parsed.data.planId,
      creditPackId: parsed.data.creditPackId,
      billingInterval: parsed.data.interval,
      currency: parsed.data.currency,
      expectedAmount,
      subtotal,
      discountAmount,
      prorationCredit,
      taxAmount,
      couponCode: validCouponCode,
      paymentMethod: parsed.data.paymentMethod,
      recurringConsent: parsed.data.recurringConsent,
      status: "initiated",
      provider: "flutterwave",
      environment: attemptEnv,
      initiatedByUid: authCtx.user.localId,
      initiatedByEmail: authCtx.user.email || "",
      createdAt: nowIso,
      updatedAt: nowIso
    });
    saveSaasState(state);
    res.status(201).json({
      txRef,
      expectedAmount,
      currency: parsed.data.currency,
      mode: initResult.mode,
      checkoutUrl: initResult.checkoutUrl,
      message: initResult.message,
      subtotal,
      discountAmount,
      prorationCredit,
      taxAmount,
      recurringNotice: parsed.data.paymentMethod === "card" ? "Auto-renewal enabled upon successful payment verification." : "Manual renewal applies for mobile money / bank transfer payments."
    });
  }));
  router.post("/billing/payments/verify", asyncHandler(async (req, res) => {
    if (!await requireAuth(req, res)) return;
    const parsed = VerifyPaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid payment verification payload." });
      return;
    }
    const authCtx = await requireOrgAccess(req, res, parsed.data.orgId, true);
    if (!authCtx) return;
    const state = loadSaasState();
    const attempt = state.paymentAttempts.find((a) => a.txRef === parsed.data.txRef);
    if (!attempt || attempt.orgId !== parsed.data.orgId) {
      res.status(404).json({ error: "Payment attempt not found for this organization." });
      return;
    }
    const runtime = getFlutterwaveRuntimeStatus();
    if (attempt.environment !== "simulated_sandbox" && runtime.configured) {
      let verified;
      try {
        verified = await verifyFlutterwaveTransaction({
          txRef: attempt.txRef,
          providerTxId: parsed.data.providerTxId
        });
      } catch (err) {
        const message = sanitizePublicError(err, "Unable to verify transaction with Flutterwave.");
        console.error("Payment verification upstream error:", message);
        res.status(502).json({ error: message });
        return;
      }
      if (!verified.verified) {
        if (verified.status === "failed") {
          attempt.status = "failed";
          attempt.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
          state.payments.unshift({
            id: newId("pay"),
            orgId: attempt.orgId,
            invoiceId: "",
            txRef: attempt.txRef,
            providerTxId: verified.providerTxId,
            provider: "flutterwave",
            environment: attempt.environment,
            amount: verified.amount || attempt.expectedAmount,
            currency: attempt.currency,
            paymentMethod: verified.paymentType || attempt.paymentMethod,
            status: "failed",
            verifiedOnServer: true,
            createdAt: attempt.createdAt,
            failureReason: verified.reason || "Payment was not confirmed successful by Flutterwave."
          });
          saveSaasState(state);
        }
        res.status(400).json({ error: verified.reason || "Transaction could not be verified as successful." });
        return;
      }
      const result2 = finalizeVerifiedPayment({
        state,
        txRef: verified.txRef,
        providerTxId: verified.providerTxId,
        amount: verified.amount,
        currency: verified.currency,
        paymentMethod: verified.paymentType || attempt.paymentMethod,
        environment: attempt.environment,
        actorUid: authCtx.user.localId,
        actorEmail: authCtx.user.email || ""
      });
      if (!result2.ok) {
        res.status(400).json({ error: result2.reason });
        return;
      }
      res.json({ verified: true, duplicate: Boolean(result2.duplicate), invoice: result2.invoice, payment: result2.payment });
      return;
    }
    if (attempt.environment !== "simulated_sandbox") {
      res.status(503).json({ error: "Flutterwave credentials are required to verify this transaction." });
      return;
    }
    if (parsed.data.sandboxOutcome === "failed") {
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      attempt.status = "failed";
      attempt.updatedAt = nowIso;
      const sub = state.subscriptions[attempt.orgId];
      if (sub && sub.status === "active") {
        sub.status = "past_due";
        sub.gracePeriodEndsAt = addDaysIso(/* @__PURE__ */ new Date(), state.providerConfig.gracePeriodDays || 7);
        sub.updatedAt = nowIso;
      }
      state.payments.unshift({
        id: newId("pay"),
        orgId: attempt.orgId,
        invoiceId: "",
        txRef: attempt.txRef,
        provider: "flutterwave",
        environment: "simulated_sandbox",
        amount: attempt.expectedAmount,
        currency: attempt.currency,
        paymentMethod: attempt.paymentMethod,
        status: "failed",
        verifiedOnServer: true,
        createdAt: attempt.createdAt,
        failureReason: "Simulated sandbox payment failure."
      });
      appendSubscriptionAudit(state, {
        orgId: attempt.orgId,
        actorUid: authCtx.user.localId,
        actorEmail: authCtx.user.email || "",
        action: "payment_failed_simulated",
        summary: `Simulated failed payment ${attempt.txRef}.`
      });
      saveSaasState(state);
      res.status(402).json({ verified: false, error: "Payment declined in sandbox simulation. Subscription moved to Past Due if previously active." });
      return;
    }
    const result = finalizeVerifiedPayment({
      state,
      txRef: attempt.txRef,
      providerTxId: `sim_tx_${Date.now()}`,
      amount: attempt.expectedAmount,
      currency: attempt.currency,
      paymentMethod: attempt.paymentMethod,
      environment: "simulated_sandbox",
      actorUid: authCtx.user.localId,
      actorEmail: authCtx.user.email || ""
    });
    if (!result.ok) {
      res.status(400).json({ error: result.reason });
      return;
    }
    res.json({
      verified: true,
      simulated: true,
      duplicate: Boolean(result.duplicate),
      invoice: result.invoice,
      payment: result.payment
    });
  }));
  router.post("/billing/webhooks/flutterwave", asyncHandler(async (req, res) => {
    if (!checkRateLimit(`webhook_${req.ip}`, 120, 6e4)) {
      res.status(429).json({ error: "Rate limit exceeded." });
      return;
    }
    const sigHeader = req.header("verif-hash");
    const signatureValid = verifyFlutterwaveWebhookSignature(sigHeader);
    const body = req.body || {};
    const txRef = String(body.data?.tx_ref || "unknown");
    const eventType = String(body.event || "charge.completed");
    const eventId = `${eventType}:${txRef}:${String(body.data?.id || "")}`;
    const state = loadSaasState();
    if (!signatureValid) {
      state.webhookEvents.unshift({
        id: newId("wh"),
        eventId,
        provider: "flutterwave",
        txRef,
        eventType,
        signatureValid: false,
        processedStatus: "rejected",
        summary: "Rejected webhook: invalid or missing verif-hash signature.",
        receivedAt: (/* @__PURE__ */ new Date()).toISOString()
      });
      saveSaasState(state);
      res.status(401).json({ error: "Invalid webhook signature." });
      return;
    }
    if (state.webhookEvents.some((e) => e.eventId === eventId && e.processedStatus === "processed")) {
      state.webhookEvents.unshift({
        id: newId("wh"),
        eventId,
        provider: "flutterwave",
        txRef,
        eventType,
        signatureValid: true,
        processedStatus: "duplicate_ignored",
        summary: `Ignored duplicate webhook delivery for ${txRef}.`,
        receivedAt: (/* @__PURE__ */ new Date()).toISOString()
      });
      saveSaasState(state);
      res.json({ received: true, duplicate: true });
      return;
    }
    let verified;
    try {
      verified = await verifyFlutterwaveTransaction({
        txRef,
        providerTxId: body.data?.id !== void 0 ? String(body.data.id) : void 0
      });
    } catch (err) {
      const message = sanitizePublicError(err, "Unable to reach Flutterwave verification API.");
      state.webhookEvents.unshift({
        id: newId("wh"),
        eventId,
        provider: "flutterwave",
        txRef,
        eventType,
        signatureValid: true,
        processedStatus: "error",
        summary: message.slice(0, 200),
        receivedAt: (/* @__PURE__ */ new Date()).toISOString()
      });
      saveSaasState(state);
      res.status(502).json({ received: true, verified: false, error: message });
      return;
    }
    if (!verified.verified) {
      state.webhookEvents.unshift({
        id: newId("wh"),
        eventId,
        provider: "flutterwave",
        txRef,
        eventType,
        signatureValid: true,
        processedStatus: "error",
        summary: verified.reason || `Transaction status ${verified.status}.`,
        receivedAt: (/* @__PURE__ */ new Date()).toISOString()
      });
      saveSaasState(state);
      res.status(200).json({ received: true, verified: false });
      return;
    }
    const result = finalizeVerifiedPayment({
      state,
      txRef: verified.txRef,
      providerTxId: verified.providerTxId,
      amount: verified.amount,
      currency: verified.currency,
      paymentMethod: verified.paymentType || "card",
      environment: getFlutterwaveRuntimeStatus().environment,
      actorUid: "webhook_flutterwave",
      actorEmail: "webhook@flutterwave"
    });
    state.webhookEvents.unshift({
      id: newId("wh"),
      eventId,
      provider: "flutterwave",
      txRef,
      eventType,
      signatureValid: true,
      processedStatus: result.duplicate ? "duplicate_ignored" : result.ok ? "processed" : "error",
      summary: result.duplicate ? "Already reconciled." : result.ok ? "Verified & activated entitlement." : result.reason || "Reconciliation error.",
      receivedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    saveSaasState(state);
    res.status(200).json({ received: true, verified: result.ok, duplicate: Boolean(result.duplicate) });
  }));
  router.post("/billing/subscription/downgrade", asyncHandler(async (req, res) => {
    if (!await requireAuth(req, res)) return;
    const parsed = DowngradeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid downgrade request." });
      return;
    }
    const authCtx = await requireOrgAccess(req, res, parsed.data.orgId, true);
    if (!authCtx) return;
    const state = loadSaasState();
    const sub = state.subscriptions[parsed.data.orgId];
    if (!sub) {
      res.status(404).json({ error: "Subscription not found." });
      return;
    }
    const targetPlan = state.plans.find((p) => p.id === parsed.data.planId);
    if (!targetPlan) {
      res.status(404).json({ error: "Target plan not found." });
      return;
    }
    if (parsed.data.immediate) {
      sub.planId = parsed.data.planId;
      sub.billingInterval = parsed.data.interval;
      sub.pendingDowngradePlanId = void 0;
      sub.pendingDowngradeInterval = void 0;
    } else {
      sub.pendingDowngradePlanId = parsed.data.planId;
      sub.pendingDowngradeInterval = parsed.data.interval;
    }
    sub.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    appendSubscriptionAudit(state, {
      orgId: sub.orgId,
      actorUid: authCtx.user.localId,
      actorEmail: authCtx.user.email || "",
      action: "plan_downgrade_scheduled",
      summary: parsed.data.immediate ? `Immediate downgrade applied to ${targetPlan.name}. Existing business records preserved.` : `Scheduled downgrade to ${targetPlan.name} (${parsed.data.interval}) at period end (${sub.currentPeriodEnd?.slice(0, 10) || "end of term"}).`
    });
    saveSaasState(state);
    res.json({ subscription: sub });
  }));
  router.post("/billing/subscription/cancel", asyncHandler(async (req, res) => {
    if (!await requireAuth(req, res)) return;
    const parsed = CancelSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid cancellation request." });
      return;
    }
    const authCtx = await requireOrgAccess(req, res, parsed.data.orgId, true);
    if (!authCtx) return;
    const state = loadSaasState();
    const sub = state.subscriptions[parsed.data.orgId];
    if (!sub) {
      res.status(404).json({ error: "Subscription not found." });
      return;
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    sub.status = "canceled";
    sub.autoRenew = false;
    sub.canceledAt = nowIso;
    sub.cancelAtPeriodEnd = !parsed.data.immediate;
    if (parsed.data.immediate) {
      sub.currentPeriodEnd = nowIso;
    }
    sub.updatedAt = nowIso;
    appendSubscriptionAudit(state, {
      orgId: sub.orgId,
      actorUid: authCtx.user.localId,
      actorEmail: authCtx.user.email || "",
      action: "subscription_canceled",
      summary: parsed.data.immediate ? `Canceled immediately. Records remain preserved for read & export. ${parsed.data.reason || ""}` : `Canceled at end of paid period (${sub.currentPeriodEnd?.slice(0, 10) || "end of term"}). Auto-renewal stopped. ${parsed.data.reason || ""}`
    });
    saveSaasState(state);
    res.json({ subscription: sub });
  }));
  router.put("/billing/profile", asyncHandler(async (req, res) => {
    if (!await requireAuth(req, res)) return;
    const parsed = BillingProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid billing profile fields." });
      return;
    }
    const authCtx = await requireOrgAccess(req, res, parsed.data.orgId, true);
    if (!authCtx) return;
    const state = loadSaasState();
    const profile = {
      ...parsed.data,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    state.billingProfiles[parsed.data.orgId] = profile;
    appendSubscriptionAudit(state, {
      orgId: parsed.data.orgId,
      actorUid: authCtx.user.localId,
      actorEmail: authCtx.user.email || "",
      action: "billing_profile_updated",
      summary: `Updated billing email (${profile.billingEmail}) and preferred currency (${profile.preferredCurrency}).`
    });
    saveSaasState(state);
    res.json({ billingProfile: profile });
  }));
  router.post("/billing/alerts", asyncHandler(async (req, res) => {
    if (!await requireAuth(req, res)) return;
    const parsed = AlertRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid alert rule payload." });
      return;
    }
    const authCtx = await requireOrgAccess(req, res, parsed.data.orgId, true);
    if (!authCtx) return;
    const state = loadSaasState();
    const sub = state.subscriptions[parsed.data.orgId];
    const plan = sub ? state.plans.find((p) => p.id === sub.planId) : null;
    const requiredFeature = parsed.data.channel === "webhook" ? "webhook_alerts" : parsed.data.category === "anomaly" ? "anomaly_detection" : "custom_alerts";
    const access = evaluateFeatureAccess({ subscription: sub, plan, feature: requiredFeature });
    if (!access.allowed) {
      res.status(403).json({ error: access.reason, requiredPlan: access.requiredPlan });
      return;
    }
    const rule = {
      id: newId("alrt"),
      ...parsed.data,
      enabled: true,
      requiredFeature,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    state.alertRules.unshift(rule);
    saveSaasState(state);
    res.status(201).json({ alertRule: rule });
  }));
  router.get("/admin/saas/overview", asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const state = loadSaasState();
    const subs = Object.values(state.subscriptions);
    const analytics = computeSaasAnalytics({
      subscriptions: subs,
      payments: state.payments,
      plans: state.plans,
      aiTransactions: state.aiCreditTransactions
    });
    const runtime = getFlutterwaveRuntimeStatus();
    res.json({
      analytics,
      plans: state.plans,
      aiCreditPacks: state.aiCreditPacks,
      addons: state.addons,
      providerConfig: state.providerConfig,
      providerRuntime: runtime,
      subscriptions: subs,
      invoices: state.invoices.slice(0, 100),
      payments: state.payments.slice(0, 100),
      webhookEvents: state.webhookEvents.slice(0, 100),
      coupons: state.coupons,
      refunds: state.refunds,
      auditLogs: state.auditLogs.slice(0, 150),
      storageStatus: defaultBillingRepo.getStatus(),
      backupsMeta: state.backupsMeta,
      supportRequests: state.supportRequests.slice(0, 100),
      aiProviders: getConfiguredProviders()
    });
  }));
  router.put("/admin/saas/plans/:planId", asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const state = loadSaasState();
    const idx = state.plans.findIndex((p) => p.id === req.params.planId);
    if (idx === -1) {
      res.status(404).json({ error: "Plan not found." });
      return;
    }
    const patch = req.body;
    const existing = state.plans[idx];
    state.plans[idx] = {
      ...existing,
      name: typeof patch.name === "string" && patch.name.trim() ? patch.name.trim().slice(0, 60) : existing.name,
      tagline: typeof patch.tagline === "string" ? patch.tagline.slice(0, 120) : existing.tagline,
      description: typeof patch.description === "string" ? patch.description.slice(0, 400) : existing.description,
      archived: typeof patch.archived === "boolean" ? patch.archived : existing.archived,
      pricing: patch.pricing ? {
        monthly: { ...existing.pricing.monthly, ...patch.pricing.monthly || {} },
        annualDiscountPct: Number.isFinite(patch.pricing.annualDiscountPct) ? Math.max(0, Math.min(60, Number(patch.pricing.annualDiscountPct))) : existing.pricing.annualDiscountPct,
        taxRatePct: Number.isFinite(patch.pricing.taxRatePct) ? Math.max(0, Math.min(50, Number(patch.pricing.taxRatePct))) : existing.pricing.taxRatePct,
        isCustomContact: typeof patch.pricing.isCustomContact === "boolean" ? patch.pricing.isCustomContact : existing.pricing.isCustomContact
      } : existing.pricing,
      quotas: patch.quotas ? { ...existing.quotas, ...patch.quotas } : existing.quotas,
      features: patch.features ? { ...existing.features, ...patch.features } : existing.features
    };
    appendSubscriptionAudit(state, {
      orgId: "platform",
      actorUid: user.localId,
      actorEmail: user.email || "",
      action: "admin_plan_updated",
      summary: `Updated plan configuration for ${state.plans[idx].name}.`
    });
    saveSaasState(state);
    res.json({ plan: state.plans[idx] });
  }));
  router.patch("/admin/saas/subscriptions/:orgId", asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const state = loadSaasState();
    const sub = state.subscriptions[req.params.orgId];
    if (!sub) {
      res.status(404).json({ error: "Organization subscription not found." });
      return;
    }
    const body = req.body;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    if (body.status && ["trialing", "active", "past_due", "paused", "canceled", "expired", "suspended"].includes(body.status)) {
      sub.status = body.status;
    }
    if (body.planId && state.plans.some((p) => p.id === body.planId)) {
      sub.planId = body.planId;
    }
    if (typeof body.extendTrialDays === "number" && body.extendTrialDays > 0 && body.extendTrialDays <= 90) {
      const baseDate = sub.trialEndsAt ? new Date(sub.trialEndsAt) : /* @__PURE__ */ new Date();
      sub.trialEndsAt = addDaysIso(baseDate, Math.floor(body.extendTrialDays));
      sub.currentPeriodEnd = sub.trialEndsAt;
      sub.status = "trialing";
    }
    if (typeof body.bonusAiCredits === "number" && body.bonusAiCredits > 0 && body.bonusAiCredits <= 1e5) {
      sub.addonCreditsRemaining = (sub.addonCreditsRemaining || 0) + Math.floor(body.bonusAiCredits);
      state.aiCreditTransactions.unshift({
        id: newId("aic"),
        orgId: sub.orgId,
        userId: user.localId,
        userEmail: user.email || "",
        feature: "basic_ai",
        specialist: "admin_grant",
        delta: Math.floor(body.bonusAiCredits),
        balanceAfter: sub.addonCreditsRemaining,
        note: "Super Administrator promotional credit grant",
        createdAt: nowIso
      });
    }
    sub.updatedAt = nowIso;
    appendSubscriptionAudit(state, {
      orgId: sub.orgId,
      actorUid: user.localId,
      actorEmail: user.email || "",
      action: "admin_subscription_updated",
      summary: `Admin updated ${sub.orgName}: plan=${sub.planId}, status=${sub.status}.`
    });
    saveSaasState(state);
    res.json({ subscription: sub });
  }));
  router.post("/admin/saas/coupons", asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const schema = z2.object({
      code: z2.string().trim().min(3).max(32),
      description: z2.string().max(180),
      discountType: z2.enum(["percent", "fixed"]),
      discountValue: z2.number().positive(),
      currency: z2.enum(["USD", "UGX", "EUR", "GBP", "KES"]).optional(),
      validFrom: z2.string().min(8).max(20),
      validUntil: z2.string().min(8).max(20),
      maxRedemptions: z2.number().int().min(0).max(1e5),
      applicablePlans: z2.array(z2.enum(["starter", "growth", "business", "enterprise"])).default([])
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid coupon parameters." });
      return;
    }
    const state = loadSaasState();
    const codeUpper = parsed.data.code.toUpperCase();
    if (state.coupons.some((c) => c.code.toUpperCase() === codeUpper)) {
      res.status(409).json({ error: "Coupon code already exists." });
      return;
    }
    const coupon = {
      id: newId("cpn"),
      ...parsed.data,
      code: codeUpper,
      redemptionsCount: 0,
      active: true,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    state.coupons.unshift(coupon);
    appendSubscriptionAudit(state, {
      orgId: "platform",
      actorUid: user.localId,
      actorEmail: user.email || "",
      action: "admin_coupon_created",
      summary: `Created coupon ${coupon.code} (${coupon.discountType === "percent" ? `${coupon.discountValue}%` : `${coupon.discountValue} ${coupon.currency || "USD"}`}).`
    });
    saveSaasState(state);
    res.status(201).json({ coupon });
  }));
  router.patch("/admin/saas/providers", asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const state = loadSaasState();
    const patch = req.body;
    state.providerConfig = {
      ...state.providerConfig,
      flutterwaveEnabled: typeof patch.flutterwaveEnabled === "boolean" ? patch.flutterwaveEnabled : state.providerConfig.flutterwaveEnabled,
      ugandaMobileMoneyEnabled: typeof patch.ugandaMobileMoneyEnabled === "boolean" ? patch.ugandaMobileMoneyEnabled : state.providerConfig.ugandaMobileMoneyEnabled,
      aiCreditPacksEnabled: typeof patch.aiCreditPacksEnabled === "boolean" ? patch.aiCreditPacksEnabled : state.providerConfig.aiCreditPacksEnabled,
      gracePeriodDays: typeof patch.gracePeriodDays === "number" ? Math.max(0, Math.min(30, Math.floor(patch.gracePeriodDays))) : state.providerConfig.gracePeriodDays,
      // Safety rule: Google Pay can only be enabled if merchant status is explicitly approved AND env flag is true
      googlePayMerchantStatus: patch.googlePayMerchantStatus && ["unverified", "pending_review", "approved"].includes(patch.googlePayMerchantStatus) ? patch.googlePayMerchantStatus : state.providerConfig.googlePayMerchantStatus,
      googlePayEnabled: Boolean(patch.googlePayEnabled) && (patch.googlePayMerchantStatus || state.providerConfig.googlePayMerchantStatus) === "approved" && getFlutterwaveRuntimeStatus().googlePayEnvFlag,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    appendSubscriptionAudit(state, {
      orgId: "platform",
      actorUid: user.localId,
      actorEmail: user.email || "",
      action: "admin_provider_config_updated",
      summary: `Updated provider configuration (Flutterwave=${state.providerConfig.flutterwaveEnabled}, GooglePay=${state.providerConfig.googlePayEnabled}).`
    });
    saveSaasState(state);
    res.json({ providerConfig: state.providerConfig });
  }));
  router.post("/admin/saas/refunds", asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const schema = z2.object({
      paymentId: z2.string().min(1),
      reason: z2.string().min(3).max(300)
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid refund request." });
      return;
    }
    const state = loadSaasState();
    const payment = state.payments.find((p) => p.id === parsed.data.paymentId);
    if (!payment || payment.status !== "successful") {
      res.status(404).json({ error: "Successful payment not found." });
      return;
    }
    let providerRefund;
    try {
      providerRefund = payment.providerTxId ? await refundFlutterwaveTransaction({ providerTxId: payment.providerTxId, amount: payment.amount }) : { ok: true, status: "simulated_sandbox", message: "Recorded locally." };
    } catch (err) {
      const message = sanitizePublicError(err, "Unable to reach Flutterwave refund API.");
      res.status(502).json({ error: message });
      return;
    }
    if (!providerRefund.ok) {
      res.status(502).json({ error: providerRefund.message });
      return;
    }
    payment.status = "refunded";
    const inv = state.invoices.find((i) => i.id === payment.invoiceId);
    if (inv) inv.status = "refunded";
    const refund = {
      id: newId("ref"),
      orgId: payment.orgId,
      paymentId: payment.id,
      txRef: payment.txRef,
      amount: payment.amount,
      currency: payment.currency,
      reason: parsed.data.reason,
      status: "processed",
      processedBy: user.email || user.localId,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    state.refunds.unshift(refund);
    appendSubscriptionAudit(state, {
      orgId: payment.orgId,
      actorUid: user.localId,
      actorEmail: user.email || "",
      action: "admin_refund_processed",
      summary: `Refunded ${payment.amount} ${payment.currency} (${payment.txRef}). Reason: ${parsed.data.reason}`
    });
    saveSaasState(state);
    res.status(201).json({ refund, message: providerRefund.message });
  }));
  router.get("/billing/support-requests/:orgId", asyncHandler(async (req, res) => {
    const orgId = String(req.params.orgId || "").trim();
    const authCtx = await requireOrgAccess(req, res, orgId, false);
    if (!authCtx) return;
    const state = loadSaasState();
    res.json({
      requests: state.supportRequests.filter((r) => r.orgId === orgId).slice(0, 50)
    });
  }));
  router.post("/billing/support-requests", asyncHandler(async (req, res) => {
    if (!checkRateLimit(`support_${req.ip}`, 20, 6e4)) {
      res.status(429).json({ error: "Too many requests. Please try again shortly." });
      return;
    }
    if (!await requireAuth(req, res)) return;
    const schema = z2.object({
      orgId: z2.string().min(1).max(128),
      orgName: z2.string().min(1).max(140),
      type: z2.enum(["support", "addon_inquiry", "data_export", "account_deletion", "enterprise_quote"]),
      subject: z2.string().trim().min(3).max(160),
      details: z2.string().trim().min(5).max(2e3)
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Please provide a valid subject and details for your request." });
      return;
    }
    const authCtx = await requireOrgAccess(req, res, parsed.data.orgId, false);
    if (!authCtx) return;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const record = await withBillingTransaction((state) => {
      const item = {
        id: newId("req"),
        orgId: parsed.data.orgId,
        orgName: parsed.data.orgName,
        userEmail: authCtx.user.email || "",
        userUid: authCtx.user.localId,
        type: parsed.data.type,
        subject: parsed.data.subject,
        details: parsed.data.details,
        status: "open",
        createdAt: nowIso,
        updatedAt: nowIso
      };
      state.supportRequests.unshift(item);
      if (state.supportRequests.length > 500) {
        state.supportRequests = state.supportRequests.slice(0, 500);
      }
      appendSubscriptionAudit(state, {
        orgId: parsed.data.orgId,
        actorUid: authCtx.user.localId,
        actorEmail: authCtx.user.email || "",
        action: `request_${parsed.data.type}`,
        summary: `Submitted ${parsed.data.type} request: ${parsed.data.subject}`
      });
      return item;
    });
    res.status(201).json({ request: record });
  }));
  router.get("/ai/org-config/:orgId", asyncHandler(async (req, res) => {
    const orgId = String(req.params.orgId || "").trim();
    const authCtx = await requireOrgAccess(req, res, orgId, false);
    if (!authCtx) return;
    const state = loadSaasState();
    const config = state.orgAiConfigs[orgId] || {
      orgId,
      customInstructions: "",
      preferredProvider: "gemini",
      defaultMode: "fast",
      updatedByEmail: "",
      updatedAt: ""
    };
    const sub = state.subscriptions[orgId] || null;
    const plan = sub ? state.plans.find((p) => p.id === sub.planId) || null : null;
    const access = evaluateFeatureAccess({
      subscription: sub,
      plan,
      feature: "org_ai_instructions"
    });
    res.json({ config, canEdit: access.allowed || authCtx.isPlatformAdmin, access });
  }));
  router.put("/ai/org-config/:orgId", asyncHandler(async (req, res) => {
    const orgId = String(req.params.orgId || "").trim();
    const authCtx = await requireOrgAccess(req, res, orgId, true);
    if (!authCtx) return;
    const schema = z2.object({
      customInstructions: z2.string().max(1200),
      preferredProvider: z2.enum(["gemini", "openai", "anthropic"]).default("gemini"),
      defaultMode: z2.enum(["fast", "deep"]).default("fast")
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid AI governance configuration." });
      return;
    }
    const updated = await withBillingTransaction((state) => {
      const sub = state.subscriptions[orgId] || null;
      const plan = sub ? state.plans.find((p) => p.id === sub.planId) || null : null;
      const access = evaluateFeatureAccess({
        subscription: sub,
        plan,
        feature: "org_ai_instructions"
      });
      if (!access.allowed && !authCtx.isPlatformAdmin) {
        return { forbidden: true, access };
      }
      const next = {
        orgId,
        customInstructions: parsed.data.customInstructions.trim(),
        preferredProvider: parsed.data.preferredProvider,
        defaultMode: parsed.data.defaultMode,
        updatedByEmail: authCtx.user.email || "",
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      state.orgAiConfigs[orgId] = next;
      appendSubscriptionAudit(state, {
        orgId,
        actorUid: authCtx.user.localId,
        actorEmail: authCtx.user.email || "",
        action: "org_ai_config_updated",
        summary: `Updated organization AI instructions (${next.customInstructions.length} chars, preferred=${next.preferredProvider}).`
      });
      return { forbidden: false, config: next };
    });
    if (updated.forbidden) {
      res.status(403).json({
        error: updated.access.reason,
        requiredPlan: updated.access.requiredPlan,
        feature: "org_ai_instructions"
      });
      return;
    }
    res.json({ config: updated.config });
  }));
  router.get("/admin/saas/health", asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const state = loadSaasState();
    const flw = getFlutterwaveRuntimeStatus();
    const gpay = isGooglePayEligible(state.providerConfig);
    res.json({
      storage: defaultBillingRepo.getStatus(),
      aiProviders: getConfiguredProviders(),
      payments: {
        flutterwaveEnabled: state.providerConfig.flutterwaveEnabled,
        flutterwaveConfigured: flw.configured,
        environment: flw.configured ? flw.environment : "simulated_sandbox",
        webhookConfigured: flw.webhookConfigured,
        googlePayEnabled: gpay.enabled,
        googlePayReason: gpay.reason
      },
      metrics: {
        subscriptionCount: Object.keys(state.subscriptions).length,
        invoiceCount: state.invoices.length,
        paymentCount: state.payments.length,
        webhookCount: state.webhookEvents.length,
        openSupportRequests: state.supportRequests.filter((r) => r.status !== "resolved").length,
        auditLogCount: state.auditLogs.length
      },
      backupsMeta: state.backupsMeta,
      checkedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
  }));
  router.get("/admin/saas/backups", asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const state = loadSaasState();
    res.json({
      storage: defaultBillingRepo.getStatus(),
      backups: state.backupsMeta
    });
  }));
  router.post("/admin/saas/backups", asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const meta = await withBillingTransaction((state) => {
      const created = defaultBillingRepo.createBackup(user.email || user.localId);
      appendSubscriptionAudit(state, {
        orgId: "platform",
        actorUid: user.localId,
        actorEmail: user.email || "",
        action: "admin_backup_created",
        summary: `Created SHA-256 checksummed billing backup ${created.filename}.`
      });
      return created;
    });
    res.status(201).json({ backup: meta });
  }));
  router.post("/admin/saas/backups/restore", asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const schema = z2.object({ filename: z2.string().min(4).max(160) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid backup filename." });
      return;
    }
    try {
      const restored = defaultBillingRepo.restoreBackup(parsed.data.filename);
      appendSubscriptionAudit(restored, {
        orgId: "platform",
        actorUid: user.localId,
        actorEmail: user.email || "",
        action: "admin_backup_restored",
        summary: `Verified checksum and restored billing snapshot ${parsed.data.filename}.`
      });
      saveSaasState(restored);
      res.json({
        ok: true,
        schemaVersion: restored.version,
        subscriptionCount: Object.keys(restored.subscriptions).length
      });
    } catch (err) {
      res.status(400).json({ error: sanitizePublicError(err, "Backup restore failed.") });
    }
  }));
  router.get("/admin/saas/support-requests", asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const state = loadSaasState();
    res.json({ requests: state.supportRequests.slice(0, 150) });
  }));
  router.patch("/admin/saas/support-requests/:id", asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const schema = z2.object({
      status: z2.enum(["open", "in_review", "resolved"])
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request status." });
      return;
    }
    const result = await withBillingTransaction((state) => {
      const target = state.supportRequests.find((r) => r.id === req.params.id);
      if (!target) return null;
      target.status = parsed.data.status;
      target.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      appendSubscriptionAudit(state, {
        orgId: target.orgId,
        actorUid: user.localId,
        actorEmail: user.email || "",
        action: "admin_support_status_updated",
        summary: `Marked ${target.type} request ${target.id} as ${parsed.data.status}.`
      });
      return target;
    });
    if (!result) {
      res.status(404).json({ error: "Support request not found." });
      return;
    }
    res.json({ request: result });
  }));
  return router;
}

// server.ts
dotenv.config();
var __filename = fileURLToPath(import.meta.url);
var __dirname = path2.dirname(__filename);
var PORT = Number(process.env.PORT || 3e3);
var isProduction = process.env.NODE_ENV === "production";
var firebaseCfg = { apiKey: "", projectId: "", databaseId: "" };
try {
  const cfgPath = path2.resolve(__dirname, "firebase-applet-config.json");
  if (fs2.existsSync(cfgPath)) {
    const cfg = JSON.parse(fs2.readFileSync(cfgPath, "utf-8"));
    firebaseCfg = {
      apiKey: cfg.apiKey || "",
      projectId: cfg.projectId || "",
      databaseId: cfg.firestoreDatabaseId || "(default)"
    };
  }
} catch (err) {
  console.error("Failed to read firebase-applet-config.json:", err instanceof Error ? err.message : String(err));
}
async function verifyFirebaseIdToken(authHeader) {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return { user: null, reason: "Missing Authorization Bearer header." };
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) return { user: null, reason: "Empty Bearer token." };
  if (!firebaseCfg.apiKey) return { user: null, reason: "Server Firebase web config missing." };
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseCfg.apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(1e4)
      }
    );
    if (!resp.ok) {
      return { user: null, reason: `Token verification rejected (HTTP ${resp.status}).` };
    }
    const data = await resp.json();
    const user = data.users?.[0];
    if (!user?.localId) {
      return { user: null, reason: "No authenticated user matched token." };
    }
    if (!user.emailVerified) {
      return { user: null, reason: "Verified email required to call protected endpoints." };
    }
    return { user };
  } catch (err) {
    console.error("ID token lookup failed:", err instanceof Error ? err.message : String(err));
    return { user: null, reason: "Unable to verify authentication token right now." };
  }
}
var AnalyzeSchema = z3.object({
  orgId: z3.string().min(1).max(128).optional(),
  question: z3.string().trim().min(2).max(2e3),
  companyContext: z3.record(z3.string(), z3.unknown()),
  provider: z3.enum(["gemini", "openai", "anthropic", "openai_compatible"]).optional().default("gemini"),
  specialist: z3.enum(["auto", "executive", "finance", "sales", "inventory", "hr", "operations", "reporting"]).optional().default("auto"),
  mode: z3.enum(["fast", "deep"]).optional().default("fast"),
  history: z3.array(
    z3.object({
      role: z3.enum(["user", "assistant"]),
      text: z3.string().max(2e3)
    })
  ).max(12).optional()
});
var globalApiLimiter = new SlidingWindowRateLimiter();
async function startServer() {
  const app = express2();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(securityHeadersMiddleware);
  app.use(express2.json({ limit: "512kb" }));
  app.use("/api", (req, res, next) => {
    const key = `api_${req.ip || "unknown"}`;
    if (!globalApiLimiter.allow(key, 180, 6e4)) {
      res.status(429).json({ error: "Rate limit exceeded. Please wait briefly before retrying." });
      return;
    }
    next();
  });
  app.get("/api/health", (_req, res) => {
    const flw = getFlutterwaveRuntimeStatus();
    const state = loadSaasState();
    const gpay = isGooglePayEligible(state.providerConfig);
    const providers = getConfiguredProviders().map((p) => ({
      id: p.id,
      configured: p.configured
    }));
    res.json({
      ok: true,
      version: "2.0.0",
      aiConfigured: providers.some((p) => p.configured),
      aiProviders: providers,
      authConfigured: Boolean(firebaseCfg.apiKey),
      billing: {
        flutterwaveConfigured: flw.configured,
        flutterwaveEnvironment: flw.configured ? flw.environment : "simulated_sandbox",
        webhookConfigured: flw.webhookConfigured
      },
      googlePay: {
        enabled: gpay.enabled,
        status: state.providerConfig.googlePayMerchantStatus,
        reason: gpay.reason
      },
      storage: defaultBillingRepo.getStatus(),
      models: {
        fast: "gemini-3.5-flash-lite",
        deep: "gemini-helium"
      }
    });
  });
  app.get("/api/docs", (_req, res) => {
    res.json({
      name: "Meridian BMS REST API",
      version: "2.0.0",
      authentication: "Bearer Firebase ID Token (verified email required for protected endpoints)",
      errorFormat: { error: "string", requiredPlan: "optional string", feature: "optional string" },
      rateLimits: {
        globalApi: "180 requests / minute / IP",
        checkout: "30 requests / minute / IP",
        webhooks: "120 requests / minute / IP",
        supportRequests: "20 requests / minute / IP"
      },
      endpoints: [
        { method: "GET", path: "/api/health", auth: "public", description: "Service, storage, AI provider, and payment readiness check." },
        { method: "GET", path: "/api/docs", auth: "public", description: "Structured API documentation." },
        { method: "GET", path: "/api/billing/catalog", auth: "public", description: "Subscription plans, feature matrix, add-ons, credit packs, and payment readiness." },
        { method: "GET", path: "/api/billing/subscription/:orgId", auth: "org_member", description: "Subscription status, quotas, AI credit balance, feature access, invoices, and payments." },
        { method: "POST", path: "/api/billing/organizations/init-trial", auth: "org_admin", description: "Initialize 14-day Free Trial with no payment card required." },
        { method: "POST", path: "/api/billing/quote", auth: "org_member", description: "Server-side pricing quote with coupon, tax, and upgrade proration." },
        { method: "POST", path: "/api/billing/checkout/initiate", auth: "org_admin", description: "Initiate Flutterwave checkout for plan upgrades or AI credit packs." },
        { method: "POST", path: "/api/billing/payments/verify", auth: "org_admin", description: "Verify payment server-side and atomically activate entitlement." },
        { method: "POST", path: "/api/billing/webhooks/flutterwave", auth: "verif-hash", description: "Signature-verified, idempotent Flutterwave webhook receiver." },
        { method: "POST", path: "/api/billing/subscription/downgrade", auth: "org_admin", description: "Schedule end-of-period or immediate plan downgrade." },
        { method: "POST", path: "/api/billing/subscription/cancel", auth: "org_admin", description: "Cancel auto-renewal immediately or at period end while preserving records." },
        { method: "PUT", path: "/api/billing/profile", auth: "org_admin", description: "Update billing profile and preferred currency." },
        { method: "POST", path: "/api/billing/alerts", auth: "org_admin", description: "Create subscription-gated operational alert rule." },
        { method: "GET", path: "/api/billing/support-requests/:orgId", auth: "org_member", description: "List organization support, add-on, export, and deletion requests." },
        { method: "POST", path: "/api/billing/support-requests", auth: "org_member", description: "Submit support, add-on inquiry, enterprise quote, data export, or account deletion request." },
        { method: "GET", path: "/api/ai/providers", auth: "verified_user", description: "Live AI provider configuration status and specialist registry." },
        { method: "POST", path: "/api/ai/analyze", auth: "org_member", description: "Entitlement-checked, credit-metered AI analysis with deterministic analytics & confidence scoring." },
        { method: "GET", path: "/api/ai/org-config/:orgId", auth: "org_member", description: "Read organization AI governance settings." },
        { method: "PUT", path: "/api/ai/org-config/:orgId", auth: "org_admin (Enterprise)", description: "Save organization custom AI instructions and preferred provider." },
        { method: "GET", path: "/api/admin/saas/overview", auth: "platform_admin", description: "Commercial SaaS analytics, subscriptions, webhooks, backups, and audit logs." },
        { method: "GET", path: "/api/admin/saas/health", auth: "platform_admin", description: "Detailed storage backend, AI providers, and payment readiness diagnostics." },
        { method: "GET", path: "/api/admin/saas/backups", auth: "platform_admin", description: "List SHA-256 checksummed billing state backups." },
        { method: "POST", path: "/api/admin/saas/backups", auth: "platform_admin", description: "Create an immediate SHA-256 checksummed billing backup." },
        { method: "POST", path: "/api/admin/saas/backups/restore", auth: "platform_admin", description: "Verify checksum and restore a recorded billing backup." },
        { method: "GET", path: "/api/admin/saas/support-requests", auth: "platform_admin", description: "View cross-tenant support and data rights queue." },
        { method: "PATCH", path: "/api/admin/saas/support-requests/:id", auth: "platform_admin", description: "Update status of a support or data rights request." }
      ]
    });
  });
  app.use("/api", createBillingRouter(verifyFirebaseIdToken, firebaseCfg));
  app.get("/api/ai/providers", async (req, res) => {
    const { user, reason } = await verifyFirebaseIdToken(req.headers.authorization);
    if (!user) {
      res.status(401).json({ error: reason || "Authentication required." });
      return;
    }
    res.json({
      providers: getConfiguredProviders(),
      specialists: Object.values(SPECIALISTS)
    });
  });
  app.post("/api/ai/analyze", async (req, res) => {
    const authHeader = req.headers.authorization;
    const { user, reason } = await verifyFirebaseIdToken(authHeader);
    if (!user || !authHeader) {
      res.status(401).json({ error: reason || "Please sign in with a verified account to use the AI Assistant." });
      return;
    }
    const parsed = AnalyzeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid analysis request payload." });
      return;
    }
    const idToken = authHeader.slice(7).trim();
    const orgId = parsed.data.orgId || (typeof parsed.data.companyContext.organizationId === "string" ? String(parsed.data.companyContext.organizationId) : void 0);
    let metering;
    let deductedFromMonthly = 0;
    let deductedFromAddon = 0;
    let orgCustomInstructions;
    if (orgId) {
      let gate;
      try {
        gate = await enforceAndMeterAiRequest({
          orgId,
          user,
          idToken,
          cfg: firebaseCfg,
          specialist: parsed.data.specialist,
          mode: parsed.data.mode
        });
      } catch (gateErr) {
        console.error("AI entitlement check error:", gateErr instanceof Error ? gateErr.message : String(gateErr));
        res.status(500).json({ error: "Unable to validate subscription entitlement right now." });
        return;
      }
      if (!gate.allowed) {
        res.status(gate.status).json({
          error: gate.error,
          requiredPlan: gate.requiredPlan,
          feature: gate.feature
        });
        return;
      }
      const state = loadSaasState();
      const sub = state.subscriptions[orgId] || null;
      const plan = sub ? state.plans.find((p) => p.id === sub.planId) || null : null;
      if (parsed.data.provider !== "gemini" && !isPlatformAdminUser(user)) {
        const providerAccess = evaluateFeatureAccess({
          subscription: sub,
          plan,
          feature: "custom_ai_providers"
        });
        if (!providerAccess.allowed) {
          refundAiCreditsForFailure({
            orgId,
            user,
            deductedFromMonthly: gate.deductedFromMonthly,
            deductedFromAddon: gate.deductedFromAddon,
            reason: "Provider requires higher subscription tier"
          });
          res.status(403).json({
            error: providerAccess.reason,
            requiredPlan: providerAccess.requiredPlan,
            feature: "custom_ai_providers"
          });
          return;
        }
      }
      const customInstrAccess = evaluateFeatureAccess({
        subscription: sub,
        plan,
        feature: "org_ai_instructions"
      });
      if (customInstrAccess.allowed || isPlatformAdminUser(user)) {
        const cfg = state.orgAiConfigs[orgId];
        if (cfg?.customInstructions) {
          orgCustomInstructions = cfg.customInstructions;
        }
      }
      deductedFromMonthly = gate.deductedFromMonthly;
      deductedFromAddon = gate.deductedFromAddon;
      metering = {
        creditCost: gate.creditCost,
        creditsRemaining: gate.creditsRemaining,
        planId: gate.planId
      };
    }
    try {
      const adapter = getAiProvider(parsed.data.provider, parsed.data.mode);
      const result = await adapter.analyze({
        question: parsed.data.question,
        companyContext: parsed.data.companyContext,
        history: parsed.data.history,
        provider: parsed.data.provider,
        specialist: parsed.data.specialist,
        mode: parsed.data.mode,
        orgCustomInstructions
      });
      res.json({
        ...result,
        ...metering ? { metering } : {}
      });
    } catch (err) {
      if (orgId && (deductedFromMonthly > 0 || deductedFromAddon > 0)) {
        try {
          refundAiCreditsForFailure({
            orgId,
            user,
            deductedFromMonthly,
            deductedFromAddon,
            reason: err instanceof Error ? err.message : "AI analysis failed"
          });
        } catch (refundErr) {
          console.error("Failed to refund AI credits after error:", refundErr instanceof Error ? refundErr.message : String(refundErr));
        }
      }
      const message = sanitizePublicError(err, "AI analysis failed.");
      console.error(`AI analyze error (${parsed.data.provider}/${parsed.data.mode}/${parsed.data.specialist}):`, message);
      const status = message.includes("PERMISSION_DENIED") || message.includes("API_KEY_INVALID") ? 403 : message.includes("RESOURCE_EXHAUSTED") || message.includes("429") ? 429 : message.includes("not configured") ? 503 : 500;
      res.status(status).json({ error: message });
    }
  });
  app.use((err, req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const isJsonSyntaxError = err instanceof SyntaxError && "status" in err && Number(err.status) === 400;
    if (isJsonSyntaxError) {
      res.status(400).json({ error: "Invalid JSON request payload." });
      return;
    }
    console.error("Unhandled server error:", req.method, req.originalUrl, err instanceof Error ? err.message : String(err));
    if (req.originalUrl.startsWith("/api")) {
      res.status(500).json({ error: "An unexpected server error occurred. Please try again." });
      return;
    }
    next(err);
  });
  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path2.resolve(__dirname, "dist");
    app.use(express2.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path2.join(distPath, "index.html"));
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Meridian BMS server listening on http://localhost:${PORT}`);
  });
}
startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
