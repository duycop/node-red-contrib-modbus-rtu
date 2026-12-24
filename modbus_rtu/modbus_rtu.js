module.exports = function (RED) {
    function MODBUS_Node(config) {
        RED.nodes.createNode(this, config);
        const node = this;

        function ModbusMsg(slaveAddress, functionCode, addressRegister, numberRegisters) {
            var payloadBuffer = Buffer.allocUnsafe(6); // Tăng kích thước payloadBuffer lên 6 byte để chứa cả slaveAddress
            payloadBuffer.writeUInt8(slaveAddress, 0); // Ghi slaveAddress vào vị trí đầu tiên của payloadBuffer
            payloadBuffer.writeUInt8(functionCode, 1); // Ghi functionCode vào vị trí thứ hai của payloadBuffer
            payloadBuffer.writeUInt16BE(addressRegister, 2); // Ghi addressRegister vào vị trí thứ ba của payloadBuffer
            payloadBuffer.writeUInt16BE(numberRegisters, 4); // Ghi numberRegisters vào vị trí thứ năm của payloadBuffer
            return payloadBuffer;
        }

        function add_crc(payload, out_crc) {
            const talbeAbs = [
                0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401,
                0xA001, 0x6C00, 0x7800, 0xB401, 0x5000, 0x9C01, 0x8801, 0x4400
            ];
            function crc16(buf) {
                let crc = 0xFFFF;
                for (let i = 0; i < buf.length; i++) {
                    let ch = buf[i];
                    crc = talbeAbs[(ch ^ crc) & 15] ^ (crc >> 4);
                    crc = talbeAbs[((ch >> 4) ^ crc) & 15] ^ (crc >> 4);
                }
                return crc;
            }
            var crc = crc16(payload);
            var crcBuffer = Buffer.alloc(2); // Allocate a buffer to hold CRC (2 bytes)
            crcBuffer.writeUInt16LE(crc, 0); // Write CRC value into the buffer (little-endian)
            out_crc.crc = crc;
            // Concatenate payload buffer and CRC buffer
            var newPayload = Buffer.concat([payload, crcBuffer]);
            return newPayload;
        }
        
        function get_float_abcd(array, indexfrom) {
		    var A = array[indexfrom + 0];
		    var B = array[indexfrom + 1];
		    var C = array[indexfrom + 2];
		    var D = array[indexfrom + 3];
		    var data = [A, B, C, D];
		    var buf = new ArrayBuffer(4);
		    var view = new DataView(buf);
		    data.forEach(function (b, i) {
		        view.setUint8(i, b);
		    });
		    return view.getFloat32(0);
		}
		
		function get_float_cdab(array, indexfrom) {
		    var A = array[indexfrom + 0];
		    var B = array[indexfrom + 1];
		    var C = array[indexfrom + 2];
		    var D = array[indexfrom + 3];
		    var data = [C, D, A, B];
		    var buf = new ArrayBuffer(4);
		    var view = new DataView(buf);
		    data.forEach(function (b, i) {
		        view.setUint8(i, b);
		    });
		    return view.getFloat32(0);
		}
		
		function get_float(payload, fn, k){
			const n = payload.length - 2;
			var data = [];
			for (var i = 3; i < n; i += 4) {
			    var value = 0;
			    if(fn==-3)
			    	value = get_float_abcd(payload, i);
			    else if(fn==-4)
			    	value = get_float_cdab(payload, i);
			    value = Math.round(value * k) / k;
			    data.push(value);
			}
			return data;
		}

        node.on('input', function (msg) {
            var id, fn, addr, count, data = [], out_crc = { crc: " " };
            try {
                fn = parseInt(config.fn);
                if (fn == 0) { //CRC only
                    data = msg.payload;
                    msg.payload = add_crc(data, out_crc);
                    node.status({ fill: "green", shape: "dot", text: "Add CRC16: 0x" + out_crc.crc.toString(16)});
                    node.send(msg);
                    return;
                } else if (fn == -2) { //CHECK CRC
                    data = msg.payload;
                    var _payload = add_crc(data, out_crc);
                    msg.crc = out_crc.crc;
					if(out_crc.crc == 0){
						node.status({ fill: "green", shape: "dot", text: `${data.length} bytes: CRC == 0`});
                    	node.send(msg);
                	}else{
                		var id=msg.payload[0];
                		var fn=msg.payload[1];
                		var txt = `id:${id} fn:${fn} CRC:0x${out_crc.crc.toString(16)}`;
                		node.status({ fill: "red", shape: "ring", text: txt});
                	}
                    return;
                } else if (fn == -1) { //dynamic
                    fn = parseInt(msg.payload.fn);
                    id = parseInt(msg.payload.id);
                    addr = parseInt(msg.payload.addr);
                    count = parseInt(msg.payload.count);
                } else if (fn == -3  || fn == -4 ) { //float
                	const lamtron = parseInt(config.lamtron);
					if(lamtron<0)lamtron=0;
					if(lamtron>9)lamtron=9;
					const Ke=[1, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9];
					const k=Ke[lamtron];
                	const data = get_float(msg.payload, fn, k);
                    msg.payload = data;
                    node.send(msg);
                    var dem = data.length;
                    node.status({ fill: "green", shape: "dot", text: `${dem} floats` });
                    return;
                } else if (fn > 0) { // GUI
                    id = parseInt(config.slave_id);
                    addr = parseInt(config.addr);
                    count = parseInt(config.count);
                }
				if (isNaN(fn) || fn<0 || fn>255){
					node.status({ fill: "red", shape: "ring", text: 'Error: fn error' });
                    node.warn('Error: fn error or NaN');
                    return;
				}
                if (isNaN(id) || id < 1 || id > 255) {
                    node.status({ fill: "red", shape: "ring", text: 'Error: id not in 1..255' });
                    node.warn('Error: id not in 1..255 or NaN');
                    return;
                }

                if (isNaN(addr) || addr < 0) {
                    node.status({ fill: "red", shape: "ring", text: "Error: addr < 0" });
                    node.warn('Error: addr < 0 or NaN');
                    return;
                }
                if (isNaN(count) || count < 1) {
                    node.status({ fill: "red", shape: "ring", text: "Error: count < 1" });
                    node.warn('Error: count < 1 or NaN');
                    return;
                }
                data = ModbusMsg(id, fn, addr, count);
                var out_crc = { crc: "  " };
                msg.payload = add_crc(data, out_crc);
                msg.crc = out_crc.crc;
                node.status({ fill: "green", shape: "dot", text: `ModbusRTU(${id},${fn},${addr},${count})` });
                node.send(msg);
            } catch (e) {
                var err = e.message;
                if (err == 'The "list[0]" argument must be an instance of Buffer or Uint8Array. Received an instance of Object') {
                    err = 'pre node must be format: msg.payload = {id: 2, fn:3, addr: 4, count: 5}';
                    node.status({ fill: "red", shape: "ring", text: "Error format" });
                } else {
                    node.status({ fill: "red", shape: "ring", text: "Error" });
                }
                node.warn(err);
            }
        });
    }

    RED.nodes.registerType("modbus_rtu", MODBUS_Node, {});
}