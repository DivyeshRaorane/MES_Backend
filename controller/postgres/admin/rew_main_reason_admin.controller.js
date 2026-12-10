import {
    getRewMainReasonsS,
    createRewMainReasonS,
    updateRewMainReasonS,
    setRewMainReasonStatusS,
} from "../../../services/admin/rew_main_reason_admin.service.js";

const fail = (res, error) => {
    const status = error.status || 500;
    if (status === 500) console.error("[RewMainReason]", error);
    return res.status(status).json({ success: false, message: error.message });
};

export const getRewMainReasonsC = async (req, res) => {
    try {
        const data = await getRewMainReasonsS({ active: req.query.active });
        return res.status(200).json({ success: true, data });
    } catch (error) { return fail(res, error); }
};

export const createRewMainReasonC = async (req, res) => {
    try {
        const data = await createRewMainReasonS(req.body || {});
        return res.status(200).json({ success: true, message: "Main reason created", data });
    } catch (error) { return fail(res, error); }
};

export const updateRewMainReasonC = async (req, res) => {
    try {
        const data = await updateRewMainReasonS(req.params.rew_main_reason_id, req.body || {});
        if (!data) return res.status(404).json({ success: false, message: "Main reason not found" });
        return res.status(200).json({ success: true, message: "Main reason updated", data });
    } catch (error) { return fail(res, error); }
};

export const setRewMainReasonStatusC = async (req, res) => {
    try {
        const data = await setRewMainReasonStatusS(req.params.rew_main_reason_id, req.body || {});
        if (!data) return res.status(404).json({ success: false, message: "Main reason not found" });
        return res.status(200).json({
            success: true,
            message: data.is_disable ? "Main reason disabled" : "Main reason enabled",
            data,
        });
    } catch (error) { return fail(res, error); }
};
