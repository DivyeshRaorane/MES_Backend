import axios from "axios";
import pool from "../../../../db/postgres.js";
import { sapAuthHeader, clearSapToken } from "../../auth/sap_auth.service.js";
import { logSapCall } from "../../sap_log.service.js";

/**
 * SAP side of a scrap reversal: goods RETURN from cost center (movement 552),
 * the opposite of the scrap goods issue (551) the scheduler posted for a
 * transactions row of type 'SCRAP' (transaction_post.service.js postScrapRow).
 *
 * POST {SAP_BASE_URL}/goods-issue-cost-center
 * {
 *   "GoodsMovementCode": "03",
 *   "PostingDate": "/Date(...)/", "DocumentDate": "/Date(...)/",
 *   "MaterialDocumentHeaderText": "MES scrap goods return",
 *   "to_MaterialDocumentItem": [{
 *     "Material": "1000000762", "Plant": "1200", "StorageLocation": "1207",
 *     "GoodsMovementType": "552", "Batch": "KWCOLW5799",
 *     "QuantityInEntryUnit": "1.00", "EntryUnit": "KM", "CostCenter": "1200001201"
 *   }]
 * }
 *
 * The item comes from the SCRAP transactions row itself (the same fields the
 * 551 used): Material = comp_material_code, Batch = comp_batch,
 * QuantityInEntryUnit = comp_quantity, Plant = plant, StorageLocation =
 * s_location, EntryUnit = uom (else SAP_SCRAP_ENTRY_UNIT), CostCenter =
 * SAP_SCRAP_COST_CENTER; GoodsMovementType = 552.
 * The successful 551 call in sap_transaction_log is only read to report its
 * material document.
 *
 * Success: StatusCode 200/201 or Data.MaterialDocument (same rule as the 551).
 * Anything else, including an HTTP error, throws err.code = "SAP_ERROR", so
 * the caller's MES transaction rolls back.
 *
 * Env (appended to SAP_BASE_URL):
 *   SAP_SCRAP_REVERSAL_ENDPOINT       default goods-issue-cost-center
 *   SAP_SCRAP_REVERSAL_MOVEMENT_TYPE  default 552
 *   SAP_SCRAP_REVERSAL_HEADER_TEXT    default "MES scrap goods return"
 *   SAP_SCRAP_GOODS_MOVEMENT_CODE / SAP_SCRAP_ENTRY_UNIT / SAP_SCRAP_COST_CENTER /
 *   SAP_TXN_PLANT / SAP_TXN_STORAGE_LOCATION   shared with the 551
 */

const EP_SCRAP_REVERSAL = () =>
    process.env.SAP_SCRAP_REVERSAL_ENDPOINT || process.env.SAP_SCRAP_GOODS_ISSUE_ENDPOINT || "goods-issue-cost-center";
const REVERSAL_MOVEMENT_TYPE = () => process.env.SAP_SCRAP_REVERSAL_MOVEMENT_TYPE || "552";
const REVERSAL_HEADER_TEXT = () => process.env.SAP_SCRAP_REVERSAL_HEADER_TEXT || "MES scrap goods return";
const GOODS_MOVEMENT_CODE = () => process.env.SAP_SCRAP_GOODS_MOVEMENT_CODE || "03";
const ENTRY_UNIT = () => process.env.SAP_SCRAP_ENTRY_UNIT || "KG";
const COST_CENTER = () => process.env.SAP_SCRAP_COST_CENTER || "1200000101";
const PLANT = () => process.env.SAP_TXN_PLANT || "1200";
const STORAGE_LOCATION = () => process.env.SAP_TXN_STORAGE_LOCATION || "1207";
const SAP_TIMEOUT_MS = Number(process.env.SAP_REQUEST_TIMEOUT_MS) || 30000;

const buildSapUrl = (endpoint) => {
    const base = (process.env.SAP_BASE_URL || "").replace(/\/+$/, "");
    return `${base}/${String(endpoint).replace(/^\/+/, "")}`;
};

const str = (v) => (v === undefined || v === null ? null : String(v));

// Same date rule as the 551: /Date(<ms>)/, shifted back SAP_DATE_OFFSET_SECONDS (default 10 s)
const SAP_DATE_OFFSET_SECONDS = Number(process.env.SAP_DATE_OFFSET_SECONDS) || 10;
const sapDate = (d = new Date()) => `/Date(${d.getTime() - SAP_DATE_OFFSET_SECONDS * 1000})/`;

const postWithAuth = async (url, payload) => {
    const send = async (forceRefresh) =>
        axios({
            method: "POST",
            url,
            data: payload,
            timeout: SAP_TIMEOUT_MS,
            headers: { "Content-Type": "application/json", ...(await sapAuthHeader(forceRefresh)) },
        });
    try {
        const response = await send(false);
        return { data: response.data ?? {}, httpStatus: response.status };
    } catch (error) {
        if (error.response?.status === 401) {
            clearSapToken();
            const response = await send(true);
            return { data: response.data ?? {}, httpStatus: response.status };
        }
        throw error;
    }
};

const readSapMessage = (resp) =>
    resp?.Data?.Message || resp?.Message || resp?.MESSAGE || resp?.message || resp?.error?.message?.value;

/** Material document of the successful 551 of this transaction (or null). */
export const findOriginalMaterialDocument = async (transactionId, db = pool) => {
    const res = await db.query(
        `SELECT material_document
           FROM sap_transaction_log
          WHERE operation = 'SCRAP_GOODS_ISSUE'
            AND status = 'SUCCESS'
            AND $1 = ANY(source_ids)
          ORDER BY log_id DESC
          LIMIT 1`,
        [transactionId]
    );
    return res.rows[0]?.material_document ?? null;
};

/**
 * Build the 552 payload for a SCRAP transactions row. Changes nothing, no SAP call.
 * @param {object} txn  transactions row (type SCRAP)
 * @param {object} [db] pg client or pool
 */
export const buildScrapReversalPayload = async (txn, db = pool) => {
    const item = {
        Material: str(txn.comp_material_code),
        Plant: str(txn.plant) || PLANT(),
        StorageLocation: str(txn.s_location) || STORAGE_LOCATION(),
        GoodsMovementType: REVERSAL_MOVEMENT_TYPE(),
        Batch: str(txn.comp_batch),
        QuantityInEntryUnit: str(txn.comp_quantity) || str(txn.conf_qty),
        EntryUnit: str(txn.uom) || ENTRY_UNIT(),
        CostCenter: COST_CENTER(),
    };

    const missing = Object.entries(item).filter(([, v]) => !v).map(([k]) => k);
    if (missing.length > 0) {
        const err = new Error(
            `Cannot build the SAP scrap reversal for transaction ${txn.transaction_id}: missing ${missing.join(", ")}.`
        );
        err.code = "VALIDATION";
        throw err;
    }

    const now = new Date();
    return {
        payload: {
            GoodsMovementCode: GOODS_MOVEMENT_CODE(),
            PostingDate: sapDate(now),
            DocumentDate: sapDate(now),
            MaterialDocumentHeaderText: REVERSAL_HEADER_TEXT(),
            to_MaterialDocumentItem: [item],
        },
        original_material_document: await findOriginalMaterialDocument(txn.transaction_id, db),
    };
};

/**
 * Post the 552 goods return for one posted SCRAP transaction.
 * @param {object} txn  transactions row (type SCRAP, status = true)
 * @param {{operation?: string, referenceType?: string, referenceId?: string, db?: object}} [opts]
 * @returns {{success, material_document, original_material_document, payload, sap_response, message}}
 */
export const reverseScrapInSAP = async (
    txn,
    { operation = "SCRAP_REVERSAL_GOODS_RETURN", referenceType = "BOBBIN", referenceId = null, db = pool } = {}
) => {
    const { payload, original_material_document } = await buildScrapReversalPayload(txn, db);
    const item = payload.to_MaterialDocumentItem[0];

    const endpoint = EP_SCRAP_REVERSAL();
    const url = buildSapUrl(endpoint);
    const startedAt = Date.now();
    console.log(`[${operation}] POST URL:`, url, JSON.stringify(payload));

    const logBase = {
        operation,
        sap_endpoint: endpoint,
        sap_url: url,
        movement_type: REVERSAL_MOVEMENT_TYPE(),
        reference_type: referenceType,
        reference_id: referenceId ?? item.Batch,
        material_code: item.Material,
        batch: item.Batch,
        source_table: "transactions",
        source_ids: [txn.transaction_id],
        request_payload: payload,
    };

    let result;
    try {
        result = await postWithAuth(url, payload);
    } catch (httpError) {
        const upstream = httpError.response?.data;
        const msg = readSapMessage(upstream) || httpError.message;
        await logSapCall({
            ...logBase,
            status: "FAILED",
            http_status_code: httpError.response?.status,
            message: msg,
            response_payload: upstream,
            error_detail: httpError.stack,
            duration_ms: Date.now() - startedAt,
        });
        const err = new Error(`SAP scrap reversal (552) failed: ${msg}`);
        err.code = "SAP_ERROR";
        err.sap_response = upstream;
        throw err;
    }

    const resp = result.data;
    const statusCode = Number(resp?.StatusCode);
    const materialDocument = resp?.Data?.MaterialDocument ?? null;
    const success = statusCode === 201 || statusCode === 200 || Boolean(materialDocument);
    const sapMessage = readSapMessage(resp);

    await logSapCall({
        ...logBase,
        status: success ? "SUCCESS" : "FAILED",
        http_status_code: statusCode || result.httpStatus,
        message: sapMessage ?? null,
        material_document: materialDocument,
        response_payload: resp,
        duration_ms: Date.now() - startedAt,
    });

    if (!success) {
        const err = new Error(`SAP scrap reversal (552) failed: ${sapMessage || "no success status returned"}`);
        err.code = "SAP_ERROR";
        err.sap_response = resp;
        throw err;
    }

    return {
        success: true,
        material_document: materialDocument,
        original_material_document,
        payload,
        sap_response: resp,
        message: sapMessage || "SAP scrap goods return (552) posted",
    };
};

export default reverseScrapInSAP;
