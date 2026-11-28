# Procedural CAD boundary

TypeScript modules for dimension-controlled shanks, round-brilliant stones, seats, prongs, elastic deformation, assembly, and geometry validation. Implement one feature at a time after foundation review. No generator or deformation implementation exists yet.

Inputs: validated blueprint revision and immutable reconstruction artifacts. Outputs: independently identified component meshes, assembly manifest, validation report, and GLB. STL is gated by separate geometry validation. OpenCascade, CadQuery, STEP, and IGES are outside the prototype scope.
