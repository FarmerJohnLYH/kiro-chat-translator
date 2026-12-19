"""Move the tied output projection outside If, so ORT can prepack it once."""
import sys
import onnx
from onnx import helper as H

model = onnx.load(sys.argv[1])
graph = model.graph
branch = graph.node[-1]
assert branch.op_type == 'If'
for attr in branch.attribute:
    body = attr.g
    weight = scale = zero = hidden = None
    for node in list(body.node):
        if node.op_type == 'Transpose' and node.input[0].startswith('model.shared.weight'):
            weight = node.input[0]
        elif node.op_type == 'DequantizeLinear' and node.input[0].startswith('model.shared.weight_transposed'):
            scale, zero = node.input[1:]
        elif node.name == '/lm_head/MatMul':
            hidden = node.input[0]
        else:
            continue
        body.node.remove(node)
    assert weight and scale and zero and hidden
    body.output[0].name = hidden
    body.output[0].type.tensor_type.shape.dim[-1].dim_value = 1024
branch.output[0] = 'hidden'

def add(op, args, outs, **kw):
    graph.node.append(H.make_node(op, args, outs, **kw))

add('Transpose', [weight], ['wt'], perm=[1, 0])
add('DynamicQuantizeLinear', ['hidden'], ['q', 'sc', 'zp'])
add('MatMulInteger', ['q', 'wt', 'zp', zero], ['i'])
add('Cast', ['i'], ['f'], to=1)
add('Mul', ['sc', scale], ['k'])
add('Mul', ['f', 'k'], ['logits'])
onnx.save(model, sys.argv[2])
