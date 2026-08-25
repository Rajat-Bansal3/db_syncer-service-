import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import DBForm from "./components/DBForm";
import type { Config } from "./types";

export default function App() {
  const [existing, _] = useState<Config | null>(null);
  const [serviceDir, setServiceDir] = useState<string>("");

  const handleSelectFolder = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        defaultPath: serviceDir,
        title: "Select Service Directory",
      });

      if (selected && typeof selected === "string") {
        setServiceDir(selected);
      }
    } catch (err) {
      console.error("Error opening folder picker:", err);
    }
  };

  return (
    <div className='min-h-screen bg-gray-950 text-white p-6'>
      <div className='flex flex-col md:flex-row md:items-center justify-between mb-6 pb-4 border-b border-gray-800 gap-4'>
        <div>
          <h1 className='text-2xl font-bold text-blue-400'>
            DB Syncer — Configuration
          </h1>
          <p className='text-xs text-gray-400 mt-1'>
            Active Directory:{" "}
            <span className='font-mono text-gray-200'>{serviceDir}</span>
          </p>
        </div>

        <button
          onClick={handleSelectFolder}
          className='self-start md:self-auto bg-gray-800 hover:bg-gray-700 text-gray-200 text-sm font-medium px-4 py-2 rounded border border-gray-700 transition-colors'
        >
          📁 Change Directory
        </button>
      </div>

      <DBForm existing={existing} serviceDir={serviceDir} />
    </div>
  );
}
