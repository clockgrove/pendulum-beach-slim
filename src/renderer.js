function noiseTexture(device) {
  const size = 512;
  const noise = device.createTexture({
    size: [size, size],
    format: "r8unorm",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });

  // A fixed table lets the shader interpolate noise in hardware. The scene
  // seed selects the origin in the table, independently of the frame clock.
  let state = 0xe54a12bf;
  const values = new Uint8Array(size * size);
  for (let i = 0; i < values.length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    values[i] = state >>> 24;
  }
  device.queue.writeTexture({ texture: noise }, values, { bytesPerRow: size }, [size, size]);
  return noise.createView();
}

export async function createRenderer(canvas) {
  if (!navigator.gpu) throw new Error("WebGPU is unavailable in this browser.");
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new Error("No WebGPU adapter is available.");
  const info = adapter.info;
  const software = Boolean(info.isFallbackAdapter || adapter.isFallbackAdapter ||
    /swiftshader|llvmpipe|lavapipe|software|warp/i.test(`${info.architecture} ${info.description}`));

  const context = canvas.getContext("webgpu");
  if (!context) throw new Error("Could not create the WebGPU canvas.");
  const response = await fetch(new URL("./beach.wgsl", import.meta.url));
  if (!response.ok) throw new Error(`Could not load beach.wgsl (HTTP ${response.status}).`);
  const code = await response.text();
  const device = await adapter.requestDevice();
  let failure;
  device.lost.then(({ message }) => {
    failure = new Error(`WebGPU device lost. ${message}`);
  });
  device.addEventListener("uncapturederror", ({ error }) => {
    failure = error;
  });

  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format });
  const module = device.createShaderModule({ label: "beach.wgsl", code });
  const pipeline = await device.createRenderPipelineAsync({
    layout: "auto",
    vertex: { module, entryPoint: "vertex" },
    fragment: { module, entryPoint: "beach", targets: [{ format }] },
  });
  const params = new Float32Array(8);
  const seedWord = new Uint32Array(params.buffer, 12, 1);
  const uniforms = device.createBuffer({
    size: params.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const sampler = device.createSampler({
    addressModeU: "repeat",
    addressModeV: "repeat",
    magFilter: "linear",
    minFilter: "linear",
  });
  const group = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: uniforms } },
      { binding: 1, resource: noiseTexture(device) },
      { binding: 2, resource: sampler },
    ],
  });

  async function draw({ width, height, time, seed, yaw, pitch, along, heightM }) {
    if (failure) throw failure;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    params.set([width, height, time, 0, yaw, pitch, along, heightM]);
    seedWord[0] = seed;
    device.queue.writeBuffer(uniforms, 0, params);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: context.getCurrentTexture().createView(),
        loadOp: "clear",
        storeOp: "store",
      }],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
    if (failure) throw failure;
  }

  return { software, draw };
}
