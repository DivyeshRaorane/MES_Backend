import {
    getRewReasonsS,
    createRewReasonS,
    updateRewReasonS,
    setRewReasonStatusS,
} from "../../../services/admin/rew_reason_admin.service.js";

const fail = (res, error) => {
    const status = error.status || 500;
    if (status === 500) console.error("[RewReason]", error);
    return res.status(status).json({ success: false, message: error.message });
};

export const getRewReasonsC = async (req, res) => {
    try {
        const data = await getRewReasonsS({ active: req.query.active });
        return res.status(200).json({ success: true, data });
    } catch (error) { return fail(res, error); }
};

export const createRewReasonC = async (req, res) => {
    try {
        const data = await createRewReasonS(req.body || {});
        return res.status(200).json({ success: true, message: "Rewinding reason created", data });
    } catch (error) { return fail(res, error); }
};

export const updateRewReasonC = async (req, res) => {
    try {
        const data = await updateRewReasonS(req.params.rew_reason_id, req.body || {});
        if (!data) return res.status(404).json({ success: false, message: "Rewinding reason not found" });
        return res.status(200).json({ success: true, message: "Rewinding reason updated", data });
    } catch (error) { return fail(res, error); }
};

export const setRewReasonStatusC = async (req, res) => {
    try {
        const data = await setRewReasonStatusS(req.params.rew_reason_id, req.body || {});
        if (!data) return res.status(404).json({ success: false, message: "Rewinding reason not found" });
        return res.status(200).json({
            success: true,
            message: data.is_disable ? "Rewinding reason disabled" : "Rewinding reason enabled",
            data,
        });
    } catch (error) { return fail(res, error); }
};
