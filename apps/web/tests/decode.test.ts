import { describe, expect, it } from "vitest";
import { encodeAbiParameters, keccak256, toBytes } from "viem";
import { decodeLogs, defaultErc20Abi, parseAbiJson } from "../lib/decode";

const transferLog = {
  address: "0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e",
  topics: [
    "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
    "0x000000000000000000000000947c43d7f927c5cad1b4fc9879739aecdfdad5c6",
    "0x00000000000000000000000002084d532c708cb392942ae7f2a8abd3e8853f6d",
  ],
  data: "0x00000000000000000000000000000000000000000000000000000000000f4240",
  blockNumber: "0x10",
  blockHash: "0xb50085b42a0cf76d783b64b88c5e2bba5e461c7cd0056f9815e65d7917c6af22",
  transactionHash: "0x0677b4d36024db2ecbc10b5188e960bd96dfe18d80b29ce3d63153026a93ddaf",
  logIndex: "0x1",
};

describe("decodeLogs", () => {
  it("decodes ERC-20 Transfer amounts as strings without losing precision", () => {
    const [event] = decodeLogs({
      logs: [transferLog],
      abi: defaultErc20Abi,
      decimals: 6,
    });
    expect(event.eventName).toBe("Transfer");
    expect(event.amount).toBe("1000000");
    expect(event.amountFormatted).toBe("1");
    expect(event.from?.toLowerCase()).toBe("0x947c43d7f927c5cad1b4fc9879739aecdfdad5c6");
  });

  it("keeps uint256 values larger than Number.MAX_SAFE_INTEGER as strings", () => {
    const huge = {
      ...transferLog,
      data: "0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
    };
    const [event] = decodeLogs({ logs: [huge], abi: defaultErc20Abi });
    expect(event.amount).toBe(
      "115792089237316195423570985008687907853269984665640564039457584007913129639935",
    );
  });

  it("decodes a custom ABI event", () => {
    const abi = parseAbiJson(
      JSON.stringify([
        {
          type: "event",
          name: "Ping",
          inputs: [{ name: "value", type: "uint256", indexed: false }],
        },
      ]),
    );
    const [event] = decodeLogs({
      logs: [
        {
          ...transferLog,
          topics: [keccak256(toBytes("Ping(uint256)"))],
          data: encodeAbiParameters([{ type: "uint256" }], [42n]),
        },
      ],
      abi,
    });
    expect(event.eventName).toBe("Ping");
    expect(event.amount).toBe("42");
  });
});
