"""Supported workflow schemas and safety bounds for saved generation metadata."""

from __future__ import annotations

MAX_GRAPH_NODES = 5000
MAX_GENERATION_STAGES = 64
PIPE_FIELDS = ("model", "clip", "vae", "positive", "negative")
POSTPROCESS_SAMPLERS = {"detailerforeachpipe", "ultimatesdupscale"}
MAX_GRAPH_LINKS = 25000
MAX_SUBGRAPH_DEPTH = 8
MAX_VALUE_DEPTH = 60
MAX_COLLECTION_DEPTH = 6
MAX_TEXT_LENGTH = 100000
MAX_NUMERIC_TEXT_LENGTH = 100
TRIGGER_ROWS_WIDGET_INDEX = 3
TRIGGER_ORIGINAL_WIDGET_INDEX = 4
BASIC_PIPE_SAMPLER_VAE_PORT = 2
LINK_INPUT_LENGTH = 2
GUI_LINK_LENGTH = 6
MUTED_MODE = 2
BYPASS_MODE = 4
UNKNOWN = object()
STANDARD_LORA_TYPES = {"loraloader", "loraloadermodelonly"}
SAMPLER_TYPES = {
    "ksampler",
    "ksampleradvanced",
    "impactksamplerbasicpipe",
    "impactksampleradvancedbasicpipe",
    "lanpaint_ksampler",
    "samplercustom",
    "samplercustomadvanced",
    "ultimatesdupscale",
    "detailerforeachpipe",
}
SAMPLING_FIELDS = ("seed", "steps", "cfg", "sampler_name", "scheduler", "denoise")
MODEL_SCHEMAS = {
    "checkpointloadersimple": ("ckpt_name", "checkpoint"),
    "checkpointloader": ("ckpt_name", "checkpoint"),
    "checkpoint loader with name (image saver)": ("ckpt_name", "checkpoint"),
    "unetloader": ("unet_name", "diffusion_model"),
    "unet loader with name (image saver)": ("unet_name", "diffusion_model"),
    "cliploader": ("clip_name", "text_encoder"),
    "dualcliploader": ("clip_name1", "text_encoder"),
    "triplecliploader": ("clip_name1", "text_encoder"),
    "vaeloader": ("vae_name", "vae"),
    "seedvr2loadvaemodel": ("model", "vae"),
    "seedvr2loadditmodel": ("model", "upscale_model"),
    "upscalemodelloader": ("model_name", "upscale_model"),
    "modelpatchloader": ("name", "unknown"),
}
# Explicit schemas include controls which are serialized but are not node inputs.
WIDGET_SCHEMAS = {
    "loraloader": ("lora_name", "strength_model", "strength_clip"),
    "loraloadermodelonly": ("lora_name", "strength_model"),
    "ksampler": ("seed", None, "steps", "cfg", "sampler_name", "scheduler", "denoise"),
    "impactksamplerbasicpipe": (
        "seed",
        None,
        "steps",
        "cfg",
        "sampler_name",
        "scheduler",
        "denoise",
    ),
    "lanpaint_ksampler": (
        "seed",
        None,
        "steps",
        "cfg",
        "sampler_name",
        "scheduler",
        "denoise",
    ),
    "ksampleradvanced": (
        "add_noise",
        "noise_seed",
        None,
        "steps",
        "cfg",
        "sampler_name",
        "scheduler",
        "start_at_step",
        "end_at_step",
        "return_with_leftover_noise",
    ),
    "input parameters (image saver)": (
        "seed",
        None,
        "steps",
        "cfg",
        "sampler",
        "scheduler",
        "denoise",
    ),
    "lora loader (loramanager)": (None, "text", "loras"),
    "lora stacker (loramanager)": (None, "text", "loras"),
    "impactwildcardencode": (
        "wildcard_text",
        "populated_text",
        "mode",
        "Select to add LoRA",
        "Select to add Wildcard",
        "seed",
        None,
    ),
    "impactwildcardprocessor": (
        "wildcard_text",
        "populated_text",
        "mode",
        "seed",
        None,
        "Select to add Wildcard",
    ),
    "seed (rgthree)": ("seed",),
    "primitiveint": ("value", None),
    "primitiveboolean": ("value",),
    "primitivestring": ("value",),
    "primitivestringmultiline": ("value",),
    "floatconstant": ("value",),
    "boolconstant": ("value",),
    "string literal": ("string",),
    "int literal": ("int",),
    "cfg literal": ("float",),
    "cliptextencode": ("text",),
    "pclazytextencode": ("text",),
    "textencodeqwenimage21": ("prompt", "negative_prompt", "resolution"),
    "emptylatentimage": ("width", "height", "batch_size"),
    "emptysd3latentimage": ("width", "height", "batch_size"),
    "emptyqnimage21latentimage": ("width", "height", "batch_size"),
    "resolutionmastersimplify": ("width", "height"),
    "unetloader": ("unet_name", "weight_dtype"),
    "unet loader with name (image saver)": ("unet_name", "weight_dtype"),
    "checkpointloadersimple": ("ckpt_name",),
    "checkpoint loader with name (image saver)": ("ckpt_name",),
    "cliploader": ("clip_name", "type", "device"),
    "vaeloader": ("vae_name",),
    "upscalemodelloader": ("model_name",),
    "modelpatchloader": ("name",),
    "promptselector": ("selected_prompts", None),
    "stringconcatenate": ("string_a", "string_b", "delimiter"),
    "stringfunction|pysssss": ("action", "tidy_tags", "text_a", "text_b", "text_c"),
    "comfyswitchnode": ("switch",),
    "switch string [crystools]": ("on_true", "on_false", "boolean"),
    "randomnoise": ("noise_seed", None),
    "ksamplerselect": ("sampler_name",),
    "basicscheduler": ("scheduler", "steps", "denoise"),
    "cfgguider": ("cfg",),
    "image saver": (
        "filename",
        "path",
        "extension",
        "steps",
        "cfg",
        "modelname",
        "sampler_name",
        "scheduler_name",
        "positive",
        "negative",
        "seed_value",
        "width",
        "height",
        "lossless_webp",
        "quality_jpeg_or_webp",
        "optimize_png",
        "counter",
        "denoise",
        "clip_skip",
        "time_format",
        "save_workflow_as_json",
        "embed_workflow",
        "additional_hashes",
        "download_civitai_data",
        "easy_remix",
        "show_preview",
        "custom",
        "label",
    ),
}
CONSTANT_FIELDS = {
    "string literal": "string",
    "int literal": "int",
    "cfg literal": "float",
    "primitivestring": "value",
    "primitivestringmultiline": "value",
    "primitiveint": "value",
    "primitiveboolean": "value",
    "floatconstant": "value",
    "boolconstant": "value",
    "impactfloat": "value",
    "primitive float [crystools]": "float",
    "seed (rgthree)": "seed",
    "float": "Number",
}
OUTPUT_FIELDS = {
    "resolutionmastersimplify": {0: "width", 1: "height"},
    "input parameters (image saver)": dict(
        enumerate(("seed", "steps", "cfg", "sampler", "scheduler", "denoise"))
    ),
    "unet loader with name (image saver)": {1: "unet_name"},
    "checkpoint loader with name (image saver)": {3: "ckpt_name"},
}
